//! Module 03 signed configuration snapshot verification and RFC 8785 JCS canonicalization.

use crate::MAX_GENERATION;
use crate::codec::{
    base64_decode_strict, base64url_decode_nopad, constant_time_eq, hex_decode_lower,
    hex_encode_lower, parse_rfc3339_utc_secs,
};
use ring::{
    digest,
    signature::{ED25519, UnparsedPublicKey},
};
use serde::{Deserialize, Deserializer, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
    net::IpAddr,
};

pub const SCHEMA_VERSION: &str = "1.0";
pub const SNAPSHOT_CONTEXT: &str = "AEGISGATE_CONFIG_V1";
pub const TRUST_CONTEXT: &str = "AEGISGATE_TRUST_V1";
pub const MAX_ARTIFACT_BYTES: usize = 4 << 20;
pub const MAX_TRUST_BYTES: usize = 32 << 10;
pub const MAX_JSON_DEPTH: usize = 24;
pub const MAX_VALIDITY_SECS: i64 = 24 * 3600;
pub const MAX_KEY_VALIDITY_SECS: i64 = 30 * 24 * 3600;
pub const MAX_KEY_OVERLAP_SECS: i64 = 24 * 3600;

/// Safe diagnostic codes matching Go `internal/configsnapshot` without echoing secrets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapshotError {
    Size,
    Depth,
    Malformed,
    Schema,
    SchemaContext,
    Deployment,
    Generation,
    Time,
    Bounds,
    Tenant,
    TenantReference,
    Duplicate,
    Hostname,
    DomainExpired,
    Origin,
    AuthPolicy,
    Route,
    RouteCollision,
    SigningKey,
    Digest,
    Signature,
    TrustBounds,
    TrustKey,
    TrustOverlap,
    TrustRoot,
    TrustVersion,
    TrustTime,
    TrustSignature,
    TrustRetired,
    TrustKeyReuse,
    TrustBundle,
}

impl SnapshotError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Size => "size",
            Self::Depth => "depth",
            Self::Malformed => "malformed",
            Self::Schema => "schema",
            Self::SchemaContext => "schema_context",
            Self::Deployment => "deployment",
            Self::Generation => "generation",
            Self::Time => "time",
            Self::Bounds => "bounds",
            Self::Tenant => "tenant",
            Self::TenantReference => "tenant_reference",
            Self::Duplicate => "duplicate",
            Self::Hostname => "hostname",
            Self::DomainExpired => "domain_expired",
            Self::Origin => "origin",
            Self::AuthPolicy => "auth_policy",
            Self::Route => "route",
            Self::RouteCollision => "route_collision",
            Self::SigningKey => "signing_key",
            Self::Digest => "digest",
            Self::Signature => "signature",
            Self::TrustBounds => "trust_bounds",
            Self::TrustKey => "trust_key",
            Self::TrustOverlap => "trust_overlap",
            Self::TrustRoot => "trust_root",
            Self::TrustVersion => "trust_version",
            Self::TrustTime => "trust_time",
            Self::TrustSignature => "trust_signature",
            Self::TrustRetired => "trust_retired",
            Self::TrustKeyReuse => "trust_key_reuse",
            Self::TrustBundle => "trust_bundle",
        }
    }
}

impl fmt::Display for SnapshotError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

impl std::error::Error for SnapshotError {}

fn deserialize_vec_or_null<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    let opt = Option::<Vec<T>>::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub schema_version: String,
    pub context: String,
    pub generation: u64,
    pub deployment_id: String,
    pub created_at: String,
    pub valid_from: String,
    pub expires_at: String,
    pub content_sha256: String,
    pub signing_key_id: String,
    pub payload: Payload,
    pub signature: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Payload {
    #[serde(deserialize_with = "deserialize_vec_or_null")]
    pub tenants: Vec<Tenant>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Tenant {
    pub id: String,
    #[serde(deserialize_with = "deserialize_vec_or_null")]
    pub domains: Vec<Domain>,
    #[serde(deserialize_with = "deserialize_vec_or_null")]
    pub origin_pools: Vec<OriginPool>,
    #[serde(deserialize_with = "deserialize_vec_or_null")]
    pub policies: Vec<Policy>,
    #[serde(deserialize_with = "deserialize_vec_or_null")]
    pub routes: Vec<Route>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Domain {
    pub id: String,
    pub tenant_id: String,
    pub hostname: String,
    pub verified_until: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OriginPool {
    pub id: String,
    pub tenant_id: String,
    pub generation: u64,
    pub endpoints: Vec<Endpoint>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Endpoint {
    pub id: String,
    pub tenant_id: String,
    pub url: String,
    pub generation: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthMode {
    Jwt,
    ApiKey,
    JwtOrApiKey,
    JwtAndApiKey,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RateLimitFailMode {
    Closed,
    LocalFallback,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JwkKey {
    pub kid: String,
    pub kty: String,
    pub alg: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crv: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub n: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub e: Option<String>,
    #[serde(rename = "use", default, skip_serializing_if = "Option::is_none")]
    pub key_use: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    pub id: String,
    pub tenant_id: String,
    pub generation: u64,
    pub auth_required: bool,
    pub jwt_issuer: String,
    pub jwt_audience: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_mode: Option<AuthMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key_hashes: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit_rpm: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit_burst: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit_fail_mode: Option<RateLimitFailMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jwks_keys: Option<Vec<JwkKey>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Route {
    pub id: String,
    pub tenant_id: String,
    pub generation: u64,
    pub domain_id: String,
    pub origin_pool_id: String,
    pub policy_id: String,
    pub path: String,
    pub methods: Vec<String>,
}

/// Strict JSON value AST with duplicate-key rejection and bounded nesting depth.
#[derive(Clone, Debug)]
enum JcsValue {
    Null,
    Bool(bool),
    IntU(u64),
    IntI(i64),
    Float(f64),
    Str(String),
    Array(Vec<JcsValue>),
    Object(Vec<(String, JcsValue)>),
}

/// Strict RFC 8259 JSON parser with exact IEEE-754 float parsing, duplicate-key rejection, and depth limit.
struct JsonParser<'a> {
    src: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn new(src: &'a [u8]) -> Self {
        Self { src, pos: 0 }
    }

    fn skip_ws(&mut self) {
        while let Some(&b) = self.src.get(self.pos) {
            if matches!(b, b' ' | b'\t' | b'\n' | b'\r') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.src.get(self.pos).copied()
    }

    fn expect(&mut self, expected: u8) -> Result<(), SnapshotError> {
        if self.peek() == Some(expected) {
            self.pos += 1;
            Ok(())
        } else {
            Err(SnapshotError::Malformed)
        }
    }

    fn parse_value(&mut self, depth: usize) -> Result<JcsValue, SnapshotError> {
        self.skip_ws();
        let b = self.peek().ok_or(SnapshotError::Malformed)?;
        match b {
            b'n' => {
                if self.src.get(self.pos..self.pos + 4) == Some(b"null") {
                    self.pos += 4;
                    Ok(JcsValue::Null)
                } else {
                    Err(SnapshotError::Malformed)
                }
            }
            b't' => {
                if self.src.get(self.pos..self.pos + 4) == Some(b"true") {
                    self.pos += 4;
                    Ok(JcsValue::Bool(true))
                } else {
                    Err(SnapshotError::Malformed)
                }
            }
            b'f' => {
                if self.src.get(self.pos..self.pos + 5) == Some(b"false") {
                    self.pos += 5;
                    Ok(JcsValue::Bool(false))
                } else {
                    Err(SnapshotError::Malformed)
                }
            }
            b'"' => Ok(JcsValue::Str(self.parse_string()?)),
            b'[' => self.parse_array(depth),
            b'{' => self.parse_object(depth),
            b'-' | b'0'..=b'9' => self.parse_number(),
            _ => Err(SnapshotError::Malformed),
        }
    }

    fn parse_hex4(&mut self) -> Result<u16, SnapshotError> {
        let slice = self
            .src
            .get(self.pos..self.pos + 4)
            .ok_or(SnapshotError::Malformed)?;
        self.pos += 4;
        let s = std::str::from_utf8(slice).map_err(|_| SnapshotError::Malformed)?;
        u16::from_str_radix(s, 16).map_err(|_| SnapshotError::Malformed)
    }

    fn parse_string(&mut self) -> Result<String, SnapshotError> {
        self.expect(b'"')?;
        let mut out = String::new();
        while self.pos < self.src.len() {
            let b = self.src[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Ok(out);
            }
            if b < 0x20 {
                return Err(SnapshotError::Malformed);
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = self.peek().ok_or(SnapshotError::Malformed)?;
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\x08'),
                    b'f' => out.push('\x0c'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let code = self.parse_hex4()?;
                        if (0xd800..=0xdbff).contains(&code) {
                            if self.src.get(self.pos..self.pos + 2) != Some(b"\\u") {
                                return Err(SnapshotError::Malformed);
                            }
                            self.pos += 2;
                            let low = self.parse_hex4()?;
                            if !(0xdc00..=0xdfff).contains(&low) {
                                return Err(SnapshotError::Malformed);
                            }
                            let cp = 0x10000
                                + (((u32::from(code) - 0xd800) << 10) | (u32::from(low) - 0xdc00));
                            let ch = char::from_u32(cp).ok_or(SnapshotError::Malformed)?;
                            out.push(ch);
                        } else if (0xdc00..=0xdfff).contains(&code) {
                            return Err(SnapshotError::Malformed);
                        } else {
                            let ch =
                                char::from_u32(u32::from(code)).ok_or(SnapshotError::Malformed)?;
                            out.push(ch);
                        }
                    }
                    _ => return Err(SnapshotError::Malformed),
                }
            } else {
                let rest = std::str::from_utf8(&self.src[self.pos..])
                    .map_err(|_| SnapshotError::Malformed)?;
                let ch = rest.chars().next().ok_or(SnapshotError::Malformed)?;
                out.push(ch);
                self.pos += ch.len_utf8();
            }
        }
        Err(SnapshotError::Malformed)
    }

    fn parse_number(&mut self) -> Result<JcsValue, SnapshotError> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                self.pos += 1;
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(SnapshotError::Malformed),
        }
        let mut is_float = false;
        if self.peek() == Some(b'.') {
            is_float = true;
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(SnapshotError::Malformed);
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            is_float = true;
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(SnapshotError::Malformed);
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        let s = std::str::from_utf8(&self.src[start..self.pos])
            .map_err(|_| SnapshotError::Malformed)?;
        if !is_float {
            if s == "-0" {
                return Ok(JcsValue::IntU(0));
            }
            if let Some(neg) = s.strip_prefix('-') {
                if let Ok(v) = format!("-{neg}").parse::<i64>() {
                    return Ok(JcsValue::IntI(v));
                }
            } else if let Ok(v) = s.parse::<u64>() {
                return Ok(JcsValue::IntU(v));
            }
        }
        let f = s.parse::<f64>().map_err(|_| SnapshotError::Malformed)?;
        if !f.is_finite() {
            return Err(SnapshotError::Malformed);
        }
        Ok(JcsValue::Float(f))
    }

    fn parse_array(&mut self, depth: usize) -> Result<JcsValue, SnapshotError> {
        let next_depth = depth + 1;
        if next_depth > MAX_JSON_DEPTH {
            return Err(SnapshotError::Depth);
        }
        self.expect(b'[')?;
        self.skip_ws();
        let mut items = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(JcsValue::Array(items));
        }
        loop {
            items.push(self.parse_value(next_depth)?);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(JcsValue::Array(items));
                }
                _ => return Err(SnapshotError::Malformed),
            }
        }
    }

    fn parse_object(&mut self, depth: usize) -> Result<JcsValue, SnapshotError> {
        let next_depth = depth + 1;
        if next_depth > MAX_JSON_DEPTH {
            return Err(SnapshotError::Depth);
        }
        self.expect(b'{')?;
        self.skip_ws();
        let mut entries = Vec::new();
        let mut seen = BTreeSet::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(JcsValue::Object(entries));
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return Err(SnapshotError::Malformed);
            }
            let key = self.parse_string()?;
            if !seen.insert(key.clone()) {
                return Err(SnapshotError::Malformed);
            }
            self.skip_ws();
            self.expect(b':')?;
            let val = self.parse_value(next_depth)?;
            entries.push((key, val));
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(JcsValue::Object(entries));
                }
                _ => return Err(SnapshotError::Malformed),
            }
        }
    }
}

fn parse_jcs_value(raw: &[u8], max_bytes: usize) -> Result<JcsValue, SnapshotError> {
    if raw.is_empty() || raw.len() > max_bytes {
        return Err(SnapshotError::Size);
    }
    if std::str::from_utf8(raw).is_err() {
        return Err(SnapshotError::Malformed);
    }
    let mut parser = JsonParser::new(raw);
    let val = parser.parse_value(0)?;
    parser.skip_ws();
    if parser.pos != raw.len() {
        return Err(SnapshotError::Malformed);
    }
    Ok(val)
}

fn write_jcs_string(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\x08' => out.push_str("\\b"),
            '\x0c' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Formats a finite `f64` according to ES6 `Number.prototype.toString` / RFC 8785 §3.2.2.3.
fn write_jcs_f64(out: &mut String, val: f64) -> Result<(), SnapshotError> {
    if !val.is_finite() {
        return Err(SnapshotError::Malformed);
    }
    if val == 0.0 {
        out.push('0');
        return Ok(());
    }
    let raw = serde_json::to_string(&val).map_err(|_| SnapshotError::Malformed)?;
    let (neg, rest) = match raw.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, raw.as_str()),
    };
    let (mantissa_str, exp_part) = match rest.split_once(['e', 'E']) {
        Some((m, e)) => (m, e.parse::<i32>().map_err(|_| SnapshotError::Malformed)?),
        None => (rest, 0),
    };
    let dot_pos = mantissa_str.find('.');
    let digits_raw: String = mantissa_str.chars().filter(|c| *c != '.').collect();
    let frac_len = dot_pos.map_or(0, |idx| mantissa_str.len() - idx - 1) as i32;
    let first_nz = digits_raw
        .find(|c: char| c != '0')
        .ok_or(SnapshotError::Malformed)?;
    let trimmed = digits_raw[first_nz..].trim_end_matches('0');
    let k = trimmed.len() as i32;
    let n = (digits_raw.len() as i32) - (first_nz as i32) - frac_len + exp_part;

    if neg {
        out.push('-');
    }
    if k <= n && n <= 21 {
        out.push_str(trimmed);
        for _ in 0..(n - k) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        let split = n as usize;
        out.push_str(&trimmed[..split]);
        out.push('.');
        out.push_str(&trimmed[split..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        out.push_str(trimmed);
    } else {
        if k == 1 {
            out.push_str(trimmed);
        } else {
            out.push_str(&trimmed[..1]);
            out.push('.');
            out.push_str(&trimmed[1..]);
        }
        let exp = n - 1;
        out.push('e');
        if exp >= 0 {
            out.push('+');
            out.push_str(&exp.to_string());
        } else {
            out.push_str(&exp.to_string());
        }
    }
    Ok(())
}

impl JcsValue {
    fn encode_into(&self, out: &mut String) -> Result<(), SnapshotError> {
        match self {
            Self::Null => out.push_str("null"),
            Self::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Self::IntU(n) => {
                use fmt::Write;
                let _ = write!(out, "{n}");
            }
            Self::IntI(n) => {
                use fmt::Write;
                let _ = write!(out, "{n}");
            }
            Self::Float(f) => write_jcs_f64(out, *f)?,
            Self::Str(s) => write_jcs_string(out, s),
            Self::Array(items) => {
                out.push('[');
                for (idx, item) in items.iter().enumerate() {
                    if idx > 0 {
                        out.push(',');
                    }
                    item.encode_into(out)?;
                }
                out.push(']');
            }
            Self::Object(entries) => {
                let mut sorted: Vec<&(String, JcsValue)> = entries.iter().collect();
                sorted.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
                out.push('{');
                for (idx, (k, v)) in sorted.iter().enumerate() {
                    if idx > 0 {
                        out.push(',');
                    }
                    write_jcs_string(out, k);
                    out.push(':');
                    v.encode_into(out)?;
                }
                out.push('}');
            }
        }
        Ok(())
    }

    fn to_jcs_bytes(&self) -> Result<Vec<u8>, SnapshotError> {
        let mut out = String::new();
        self.encode_into(&mut out)?;
        Ok(out.into_bytes())
    }

    fn get_field(&self, key: &str) -> Option<&JcsValue> {
        match self {
            Self::Object(entries) => entries.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    fn without_field(&self, key: &str) -> Result<Self, SnapshotError> {
        match self {
            Self::Object(entries) => Ok(Self::Object(
                entries.iter().filter(|(k, _)| k != key).cloned().collect(),
            )),
            _ => Err(SnapshotError::Malformed),
        }
    }
}

/// Canonicalizes arbitrary bounded JSON bytes using RFC 8785 JCS.
pub fn canonicalize_json(raw: &[u8], max_bytes: usize) -> Result<Vec<u8>, SnapshotError> {
    let val = parse_jcs_value(raw, max_bytes)?;
    val.to_jcs_bytes()
}

pub fn is_valid_identifier(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 128
        && b[0].is_ascii_alphanumeric()
        && b[1..]
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

pub fn is_valid_hostname(s: &str) -> bool {
    if s.is_empty()
        || s.len() > 253
        || !s.contains('.')
        || s.ends_with('.')
        || !s.is_ascii()
        || s.bytes().any(|b| b.is_ascii_uppercase())
    {
        return false;
    }
    if s.parse::<IpAddr>().is_ok() {
        return false;
    }
    for label in s.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
        {
            return false;
        }
    }
    for suffix in [
        ".localhost",
        ".local",
        ".internal",
        ".invalid",
        ".test",
        ".home.arpa",
    ] {
        if s.ends_with(suffix) {
            return false;
        }
    }
    true
}

pub fn is_secure_https_url(raw: &str, is_origin: bool) -> bool {
    if raw.is_empty()
        || raw.len() > 2048
        || raw.contains(['\\', '?', '#'])
        || raw.chars().any(char::is_control)
    {
        return false;
    }
    let Some(rest) = raw.strip_prefix("https://") else {
        return false;
    };
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = match authority.split_once(':') {
        Some((h, port)) => {
            if port != "443" {
                return false;
            }
            h
        }
        None => authority,
    };
    if !is_valid_hostname(host) {
        return false;
    }
    if is_origin && !path.is_empty() && path != "/" {
        return false;
    }
    true
}

pub fn is_valid_route_path_and_methods(path: &str, methods: &[String]) -> bool {
    if path.is_empty()
        || path.len() > 1024
        || !path.starts_with('/')
        || path.contains(['?', '#', '%', '\\'])
        || path.chars().any(char::is_control)
        || path.contains("//")
        || methods.is_empty()
        || methods.len() > 7
    {
        return false;
    }
    if path.split('/').any(|part| part == "." || part == "..") {
        return false;
    }
    let mut seen = BTreeSet::new();
    for method in methods {
        if !seen.insert(method.as_str()) {
            return false;
        }
        if !matches!(
            method.as_str(),
            "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS"
        ) {
            return false;
        }
    }
    true
}

fn valid_gen(n: u64) -> bool {
    n > 0 && n <= MAX_GENERATION
}

fn validate_jwk(key: &JwkKey) -> Result<(), SnapshotError> {
    if !is_valid_identifier(&key.kid) {
        return Err(SnapshotError::AuthPolicy);
    }
    if let Some(u) = &key.key_use
        && u != "sig"
    {
        return Err(SnapshotError::AuthPolicy);
    }
    match (key.kty.as_str(), key.alg.as_str()) {
        ("OKP", "EdDSA") => {
            if key.crv.as_deref() != Some("Ed25519") {
                return Err(SnapshotError::AuthPolicy);
            }
            let x = key.x.as_deref().ok_or(SnapshotError::AuthPolicy)?;
            let bytes = base64url_decode_nopad(x).map_err(|_| SnapshotError::AuthPolicy)?;
            if bytes.len() != 32 {
                return Err(SnapshotError::AuthPolicy);
            }
        }
        ("EC", "ES256") => {
            if key.crv.as_deref() != Some("P-256") {
                return Err(SnapshotError::AuthPolicy);
            }
            let x = key.x.as_deref().ok_or(SnapshotError::AuthPolicy)?;
            let y = key.y.as_deref().ok_or(SnapshotError::AuthPolicy)?;
            let xb = base64url_decode_nopad(x).map_err(|_| SnapshotError::AuthPolicy)?;
            let yb = base64url_decode_nopad(y).map_err(|_| SnapshotError::AuthPolicy)?;
            if xb.len() != 32 || yb.len() != 32 {
                return Err(SnapshotError::AuthPolicy);
            }
        }
        ("RSA", "RS256") => {
            let n = key.n.as_deref().ok_or(SnapshotError::AuthPolicy)?;
            let e = key.e.as_deref().ok_or(SnapshotError::AuthPolicy)?;
            let nb = base64url_decode_nopad(n).map_err(|_| SnapshotError::AuthPolicy)?;
            let eb = base64url_decode_nopad(e).map_err(|_| SnapshotError::AuthPolicy)?;
            if nb.len() < 256 || eb.is_empty() {
                return Err(SnapshotError::AuthPolicy);
            }
        }
        _ => return Err(SnapshotError::AuthPolicy),
    }
    Ok(())
}

/// Validates complete payload read-model invariants without DNS or network I/O.
pub fn validate_payload(payload: &Payload, now_unix_secs: i64) -> Result<(), SnapshotError> {
    if payload.tenants.len() > 128 {
        return Err(SnapshotError::Bounds);
    }
    let mut tenants = BTreeSet::new();
    let mut hosts = BTreeSet::new();
    let mut total: usize = 0;

    for tenant in &payload.tenants {
        if !is_valid_identifier(&tenant.id) || !tenants.insert(tenant.id.as_str()) {
            return Err(SnapshotError::Tenant);
        }
        total = total
            .saturating_add(tenant.domains.len())
            .saturating_add(tenant.origin_pools.len())
            .saturating_add(tenant.policies.len())
            .saturating_add(tenant.routes.len());
        if total > 8192
            || tenant.domains.len() > 1024
            || tenant.origin_pools.len() > 1024
            || tenant.policies.len() > 1024
            || tenant.routes.len() > 4096
        {
            return Err(SnapshotError::Bounds);
        }

        let mut domain_ids = BTreeSet::new();
        let mut pool_ids = BTreeSet::new();
        let mut policy_ids = BTreeSet::new();
        let mut route_ids = BTreeSet::new();
        let mut matches = BTreeSet::new();

        for domain in &tenant.domains {
            if domain.tenant_id != tenant.id || !is_valid_identifier(&domain.id) {
                return Err(SnapshotError::TenantReference);
            }
            if !domain_ids.insert(domain.id.as_str()) {
                return Err(SnapshotError::Duplicate);
            }
            if !is_valid_hostname(&domain.hostname) || !hosts.insert(domain.hostname.as_str()) {
                return Err(SnapshotError::Hostname);
            }
            let verified_until = parse_rfc3339_utc_secs(&domain.verified_until)
                .map_err(|_| SnapshotError::DomainExpired)?;
            if verified_until <= now_unix_secs {
                return Err(SnapshotError::DomainExpired);
            }
        }

        for pool in &tenant.origin_pools {
            if pool.tenant_id != tenant.id || !is_valid_identifier(&pool.id) {
                return Err(SnapshotError::TenantReference);
            }
            if !pool_ids.insert(pool.id.as_str()) {
                return Err(SnapshotError::Duplicate);
            }
            if !valid_gen(pool.generation) || pool.endpoints.is_empty() || pool.endpoints.len() > 64
            {
                return Err(SnapshotError::Origin);
            }
            total = total.saturating_add(pool.endpoints.len());
            if total > 8192 {
                return Err(SnapshotError::Bounds);
            }
            let mut ep_ids = BTreeSet::new();
            let mut ep_urls = BTreeSet::new();
            for ep in &pool.endpoints {
                if ep.tenant_id != tenant.id || !is_valid_identifier(&ep.id) {
                    return Err(SnapshotError::TenantReference);
                }
                if !ep_ids.insert(ep.id.as_str()) || !ep_urls.insert(ep.url.as_str()) {
                    return Err(SnapshotError::Duplicate);
                }
                if !valid_gen(ep.generation) || !is_secure_https_url(&ep.url, true) {
                    return Err(SnapshotError::Origin);
                }
            }
        }

        for policy in &tenant.policies {
            if policy.tenant_id != tenant.id || !is_valid_identifier(&policy.id) {
                return Err(SnapshotError::TenantReference);
            }
            if !policy_ids.insert(policy.id.as_str()) {
                return Err(SnapshotError::Duplicate);
            }
            if !valid_gen(policy.generation)
                || !policy.auth_required
                || !is_secure_https_url(&policy.jwt_issuer, false)
                || policy.jwt_audience.is_empty()
                || policy.jwt_audience.len() > 256
                || policy.jwt_audience.chars().any(char::is_control)
            {
                return Err(SnapshotError::AuthPolicy);
            }
            if let Some(hashes) = &policy.api_key_hashes {
                if hashes.len() > 256 {
                    return Err(SnapshotError::Bounds);
                }
                for h in hashes {
                    if h.len() != 64 || hex_decode_lower(h).is_err() {
                        return Err(SnapshotError::AuthPolicy);
                    }
                }
            }
            if matches!(
                policy.auth_mode,
                Some(AuthMode::ApiKey) | Some(AuthMode::JwtAndApiKey)
            ) && policy.api_key_hashes.as_ref().is_none_or(Vec::is_empty)
            {
                return Err(SnapshotError::AuthPolicy);
            }
            if let Some(rpm) = policy.rate_limit_rpm
                && (rpm == 0 || rpm > 10_000_000)
            {
                return Err(SnapshotError::AuthPolicy);
            }
            if let Some(burst) = policy.rate_limit_burst
                && (burst == 0 || burst > 1_000_000)
            {
                return Err(SnapshotError::AuthPolicy);
            }
            if let Some(keys) = &policy.jwks_keys {
                if keys.len() > 32 {
                    return Err(SnapshotError::Bounds);
                }
                let mut kids = BTreeSet::new();
                for key in keys {
                    if !kids.insert(key.kid.as_str()) {
                        return Err(SnapshotError::Duplicate);
                    }
                    validate_jwk(key)?;
                }
            }
        }

        for route in &tenant.routes {
            if route.tenant_id != tenant.id || !is_valid_identifier(&route.id) {
                return Err(SnapshotError::TenantReference);
            }
            if !route_ids.insert(route.id.as_str()) {
                return Err(SnapshotError::Duplicate);
            }
            if !valid_gen(route.generation)
                || !is_valid_route_path_and_methods(&route.path, &route.methods)
            {
                return Err(SnapshotError::Route);
            }
            if !domain_ids.contains(route.domain_id.as_str())
                || !pool_ids.contains(route.origin_pool_id.as_str())
                || !policy_ids.contains(route.policy_id.as_str())
            {
                return Err(SnapshotError::TenantReference);
            }
            for method in &route.methods {
                let key = (&route.domain_id, &route.path, method);
                if !matches.insert(key) {
                    return Err(SnapshotError::RouteCollision);
                }
            }
        }
    }

    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrustedKeyInput {
    pub id: String,
    pub public_key: String,
    pub not_before: String,
    pub not_after: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retired_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustedKey {
    pub id: String,
    pub public_key: [u8; 32],
    pub not_before: i64,
    pub not_after: i64,
    pub retired_at: Option<i64>,
}

impl TrustedKey {
    pub fn from_input(input: &TrustedKeyInput) -> Result<Self, SnapshotError> {
        if !is_valid_identifier(&input.id) {
            return Err(SnapshotError::TrustKey);
        }
        let pk_bytes =
            base64_decode_strict(&input.public_key).map_err(|_| SnapshotError::TrustKey)?;
        let public_key: [u8; 32] = pk_bytes.try_into().map_err(|_| SnapshotError::TrustKey)?;
        let not_before =
            parse_rfc3339_utc_secs(&input.not_before).map_err(|_| SnapshotError::TrustKey)?;
        let not_after =
            parse_rfc3339_utc_secs(&input.not_after).map_err(|_| SnapshotError::TrustKey)?;
        if not_after <= not_before || (not_after - not_before) > MAX_KEY_VALIDITY_SECS {
            return Err(SnapshotError::TrustKey);
        }
        let retired_at = match &input.retired_at {
            Some(ts) if ts != "0001-01-01T00:00:00Z" => {
                let r = parse_rfc3339_utc_secs(ts).map_err(|_| SnapshotError::TrustKey)?;
                if r < not_before || r > not_after {
                    return Err(SnapshotError::TrustKey);
                }
                Some(r)
            }
            _ => None,
        };
        Ok(Self {
            id: input.id.clone(),
            public_key,
            not_before,
            not_after,
            retired_at,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrustBundle {
    pub context: String,
    pub environment: String,
    pub version: u64,
    pub issued_at: String,
    pub expires_at: String,
    pub keys: Vec<TrustedKeyInput>,
    pub signature: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
struct TrustFileKeysWrapper {
    keys: Vec<TrustedKeyInput>,
}

/// Immutable Ed25519 snapshot verification trust store.
#[derive(Clone, Debug)]
pub struct TrustStore {
    keys: BTreeMap<String, TrustedKey>,
    root: Option<[u8; 32]>,
    environment: String,
    version: u64,
    expires_at: Option<i64>,
    retired: BTreeSet<String>,
}

impl TrustStore {
    pub fn from_keys(keys: Vec<TrustedKey>) -> Result<Self, SnapshotError> {
        if keys.is_empty() || keys.len() > 2 {
            return Err(SnapshotError::TrustBounds);
        }
        let mut map = BTreeMap::new();
        for k in &keys {
            if !is_valid_identifier(&k.id)
                || k.not_after <= k.not_before
                || (k.not_after - k.not_before) > MAX_KEY_VALIDITY_SECS
                || k.retired_at
                    .is_some_and(|r| r < k.not_before || r > k.not_after)
            {
                return Err(SnapshotError::TrustKey);
            }
            if map.contains_key(&k.id) {
                return Err(SnapshotError::TrustKey);
            }
            map.insert(k.id.clone(), k.clone());
        }
        if keys.len() == 2 {
            let start = keys[0].not_before.max(keys[1].not_before);
            let end = keys[0].not_after.min(keys[1].not_after);
            if end - start > MAX_KEY_OVERLAP_SECS {
                return Err(SnapshotError::TrustOverlap);
            }
        }
        Ok(Self {
            keys: map,
            root: None,
            environment: String::new(),
            version: 0,
            expires_at: None,
            retired: BTreeSet::new(),
        })
    }

    /// Loads an out-of-band provisioned trust file (`Vec<TrustedKeyInput>`, `{"keys": [...]}`, or `TrustBundle`).
    pub fn from_trust_file(raw: &[u8], now_unix_secs: i64) -> Result<Self, SnapshotError> {
        if raw.is_empty() || raw.len() > MAX_TRUST_BYTES {
            return Err(SnapshotError::TrustBounds);
        }
        if let Ok(keys_input) = serde_json::from_slice::<Vec<TrustedKeyInput>>(raw) {
            let keys = keys_input
                .iter()
                .map(TrustedKey::from_input)
                .collect::<Result<Vec<_>, _>>()?;
            return Self::from_keys(keys);
        }
        if let Ok(wrapper) = serde_json::from_slice::<TrustFileKeysWrapper>(raw) {
            let keys = wrapper
                .keys
                .iter()
                .map(TrustedKey::from_input)
                .collect::<Result<Vec<_>, _>>()?;
            return Self::from_keys(keys);
        }
        if let Ok(bundle) = serde_json::from_slice::<TrustBundle>(raw) {
            if bundle.context != TRUST_CONTEXT || !is_valid_identifier(&bundle.environment) {
                return Err(SnapshotError::TrustBundle);
            }
            let issued_at =
                parse_rfc3339_utc_secs(&bundle.issued_at).map_err(|_| SnapshotError::TrustTime)?;
            let expires_at =
                parse_rfc3339_utc_secs(&bundle.expires_at).map_err(|_| SnapshotError::TrustTime)?;
            if now_unix_secs < issued_at
                || now_unix_secs >= expires_at
                || (expires_at - issued_at) > MAX_VALIDITY_SECS
            {
                return Err(SnapshotError::TrustTime);
            }
            let keys = bundle
                .keys
                .iter()
                .map(TrustedKey::from_input)
                .collect::<Result<Vec<_>, _>>()?;
            let mut store = Self::from_keys(keys)?;
            store.environment = bundle.environment;
            store.version = bundle.version;
            store.expires_at = Some(expires_at);
            return Ok(store);
        }
        Err(SnapshotError::TrustBundle)
    }

    /// Bootstraps a TrustStore from a pinned root Ed25519 public key and signed TrustBundle.
    pub fn bootstrap_signed_bundle(
        root_public_key: [u8; 32],
        environment: &str,
        raw: &[u8],
        now_unix_secs: i64,
    ) -> Result<Self, SnapshotError> {
        if !is_valid_identifier(environment) {
            return Err(SnapshotError::TrustRoot);
        }
        let base = Self {
            keys: BTreeMap::new(),
            root: Some(root_public_key),
            environment: environment.to_owned(),
            version: 0,
            expires_at: None,
            retired: BTreeSet::new(),
        };
        base.with_signed_bundle(raw, now_unix_secs)
    }

    /// Rotates TrustStore using a root-signed TrustBundle, enforcing monotonic version and retirement.
    pub fn with_signed_bundle(
        &self,
        raw: &[u8],
        now_unix_secs: i64,
    ) -> Result<Self, SnapshotError> {
        let root = self.root.ok_or(SnapshotError::TrustRoot)?;
        if raw.is_empty() || raw.len() > MAX_TRUST_BYTES {
            return Err(SnapshotError::TrustBounds);
        }
        let jcs_val = parse_jcs_value(raw, MAX_TRUST_BYTES)?;
        let bundle: TrustBundle =
            serde_json::from_slice(raw).map_err(|_| SnapshotError::TrustBundle)?;
        if bundle.context != TRUST_CONTEXT
            || bundle.environment != self.environment
            || bundle.version <= self.version
            || bundle.version > MAX_GENERATION
        {
            return Err(SnapshotError::TrustVersion);
        }
        let issued_at =
            parse_rfc3339_utc_secs(&bundle.issued_at).map_err(|_| SnapshotError::TrustTime)?;
        let expires_at =
            parse_rfc3339_utc_secs(&bundle.expires_at).map_err(|_| SnapshotError::TrustTime)?;
        if now_unix_secs < issued_at
            || now_unix_secs >= expires_at
            || (expires_at - issued_at) > MAX_VALIDITY_SECS
        {
            return Err(SnapshotError::TrustTime);
        }
        let sig =
            base64_decode_strict(&bundle.signature).map_err(|_| SnapshotError::TrustSignature)?;
        if sig.len() != 64 {
            return Err(SnapshotError::TrustSignature);
        }
        let unsigned = jcs_val
            .without_field("signature")
            .map_err(|_| SnapshotError::TrustBundle)?
            .to_jcs_bytes()?;
        let mut msg = Vec::with_capacity(TRUST_CONTEXT.len() + 1 + unsigned.len());
        msg.extend_from_slice(TRUST_CONTEXT.as_bytes());
        msg.push(0);
        msg.extend_from_slice(&unsigned);

        UnparsedPublicKey::new(&ED25519, &root)
            .verify(&msg, &sig)
            .map_err(|_| SnapshotError::TrustSignature)?;

        let keys = bundle
            .keys
            .iter()
            .map(TrustedKey::from_input)
            .collect::<Result<Vec<_>, _>>()?;
        let mut next = Self::from_keys(keys)?;
        next.root = Some(root);
        next.environment = self.environment.clone();
        next.version = bundle.version;
        next.expires_at = Some(expires_at);
        next.retired.extend(self.retired.iter().cloned());

        for (id, k) in &self.keys {
            if !next.keys.contains_key(id) || k.retired_at.is_some_and(|r| now_unix_secs >= r) {
                next.retired.insert(id.clone());
            }
        }
        for (id, k) in &next.keys {
            if next.retired.contains(id) && k.retired_at.is_none_or(|r| now_unix_secs < r) {
                return Err(SnapshotError::TrustRetired);
            }
            if let Some(old) = self.keys.get(id)
                && (old.public_key != k.public_key
                    || old.not_before != k.not_before
                    || old.not_after != k.not_after
                    || old
                        .retired_at
                        .is_some_and(|old_r| k.retired_at.is_none_or(|new_r| new_r > old_r)))
            {
                return Err(SnapshotError::TrustKeyReuse);
            }
        }
        Ok(next)
    }

    pub fn key_for_verification(
        &self,
        id: &str,
        created_at: i64,
        now_unix_secs: i64,
    ) -> Result<[u8; 32], SnapshotError> {
        let k = self.keys.get(id).ok_or(SnapshotError::SigningKey)?;
        if self.retired.contains(id)
            || created_at < k.not_before
            || created_at >= k.not_after
            || now_unix_secs < k.not_before
            || now_unix_secs >= k.not_after
            || k.retired_at.is_some_and(|r| now_unix_secs >= r)
            || self.expires_at.is_some_and(|exp| now_unix_secs >= exp)
        {
            return Err(SnapshotError::SigningKey);
        }
        Ok(k.public_key)
    }
}

/// Verifies a signed `AEGISGATE_CONFIG_V1` snapshot against `trust`, `deployment_id`, `min_generation`, and `now_unix_secs`.
pub fn verify_snapshot(
    raw: &[u8],
    trust: &TrustStore,
    deployment_id: &str,
    min_generation: u64,
    now_unix_secs: i64,
) -> Result<Envelope, SnapshotError> {
    verify_internal(
        raw,
        trust,
        deployment_id,
        min_generation,
        now_unix_secs,
        false,
    )
}

/// Verifies an already-expired durable checkpoint against still-trusted keys (`valid_from <= now`).
pub fn verify_checkpoint(
    raw: &[u8],
    trust: &TrustStore,
    deployment_id: &str,
    now_unix_secs: i64,
) -> Result<Envelope, SnapshotError> {
    verify_internal(raw, trust, deployment_id, 0, now_unix_secs, true)
}

fn verify_internal(
    raw: &[u8],
    trust: &TrustStore,
    deployment_id: &str,
    min_generation: u64,
    now_unix_secs: i64,
    checkpoint: bool,
) -> Result<Envelope, SnapshotError> {
    let jcs_root = parse_jcs_value(raw, MAX_ARTIFACT_BYTES)?;
    let env: Envelope = serde_json::from_slice(raw).map_err(|_| SnapshotError::Schema)?;

    if env.schema_version != SCHEMA_VERSION || env.context != SNAPSHOT_CONTEXT {
        return Err(SnapshotError::SchemaContext);
    }
    if env.deployment_id != deployment_id || !is_valid_identifier(deployment_id) {
        return Err(SnapshotError::Deployment);
    }
    if !is_valid_identifier(&env.signing_key_id) {
        return Err(SnapshotError::Deployment);
    }
    if env.generation <= min_generation || env.generation > MAX_GENERATION {
        return Err(SnapshotError::Generation);
    }

    let created_at = parse_rfc3339_utc_secs(&env.created_at).map_err(|_| SnapshotError::Time)?;
    let valid_from = parse_rfc3339_utc_secs(&env.valid_from).map_err(|_| SnapshotError::Time)?;
    let expires_at = parse_rfc3339_utc_secs(&env.expires_at).map_err(|_| SnapshotError::Time)?;

    if valid_from < created_at
        || expires_at <= valid_from
        || (expires_at - created_at) > MAX_VALIDITY_SECS
    {
        return Err(SnapshotError::Time);
    }
    let semantic_time = if checkpoint {
        if now_unix_secs < valid_from {
            return Err(SnapshotError::Time);
        }
        valid_from
    } else {
        if now_unix_secs < valid_from || now_unix_secs >= expires_at {
            return Err(SnapshotError::Time);
        }
        now_unix_secs
    };

    validate_payload(&env.payload, semantic_time)?;

    let pubkey = trust.key_for_verification(&env.signing_key_id, created_at, now_unix_secs)?;

    let payload_jcs = jcs_root
        .get_field("payload")
        .ok_or(SnapshotError::Schema)?
        .to_jcs_bytes()?;
    let payload_digest = digest::digest(&digest::SHA256, &payload_jcs);
    let expected_hex = hex_encode_lower(payload_digest.as_ref());
    if env.content_sha256.len() != 64
        || hex_decode_lower(&env.content_sha256).is_err()
        || !constant_time_eq(expected_hex.as_bytes(), env.content_sha256.as_bytes())
    {
        return Err(SnapshotError::Digest);
    }

    let sig = base64_decode_strict(&env.signature).map_err(|_| SnapshotError::Signature)?;
    if sig.len() != 64 {
        return Err(SnapshotError::Signature);
    }
    let signing_bytes = signing_input_from_jcs(&jcs_root)?;
    UnparsedPublicKey::new(&ED25519, &pubkey)
        .verify(&signing_bytes, &sig)
        .map_err(|_| SnapshotError::Signature)?;

    Ok(env)
}

fn signing_input_from_jcs(jcs_root: &JcsValue) -> Result<Vec<u8>, SnapshotError> {
    let unsigned = jcs_root.without_field("signature")?.to_jcs_bytes()?;
    let mut out = Vec::with_capacity(SNAPSHOT_CONTEXT.len() + 1 + unsigned.len());
    out.extend_from_slice(SNAPSHOT_CONTEXT.as_bytes());
    out.push(0);
    out.extend_from_slice(&unsigned);
    Ok(out)
}

/// Computes canonical `AEGISGATE_CONFIG_V1\0` signing bytes from an `Envelope` (without signature).
pub fn envelope_signing_bytes(env: &Envelope) -> Result<Vec<u8>, SnapshotError> {
    let raw = serde_json::to_vec(env).map_err(|_| SnapshotError::Malformed)?;
    let jcs_root = parse_jcs_value(&raw, MAX_ARTIFACT_BYTES)?;
    signing_input_from_jcs(&jcs_root)
}

/// Computes canonical `content_sha256` hex digest for a `Payload`.
pub fn payload_content_sha256(payload: &Payload) -> Result<String, SnapshotError> {
    let raw = serde_json::to_vec(payload).map_err(|_| SnapshotError::Malformed)?;
    let jcs = canonicalize_json(&raw, MAX_ARTIFACT_BYTES)?;
    let d = digest::digest(&digest::SHA256, &jcs);
    Ok(hex_encode_lower(d.as_ref()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::codec::{base64_encode, format_rfc3339_utc_secs};
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn sign_envelope_for_test(mut env: Envelope, key_pair: &Ed25519KeyPair) -> Vec<u8> {
        env.schema_version = SCHEMA_VERSION.into();
        env.context = SNAPSHOT_CONTEXT.into();
        env.content_sha256 = payload_content_sha256(&env.payload).unwrap();
        env.signature = String::new();
        let signing_input = envelope_signing_bytes(&env).unwrap();
        let sig = key_pair.sign(&signing_input);
        env.signature = base64_encode(sig.as_ref());
        let raw = serde_json::to_vec(&env).unwrap();
        canonicalize_json(&raw, MAX_ARTIFACT_BYTES).unwrap()
    }

    fn base_clock() -> i64 {
        parse_rfc3339_utc_secs("2026-11-11T00:00:00Z").unwrap()
    }

    fn sample_envelope(now: i64) -> Envelope {
        Envelope {
            schema_version: SCHEMA_VERSION.into(),
            context: SNAPSHOT_CONTEXT.into(),
            generation: 1,
            deployment_id: "deployment-local".into(),
            created_at: format_rfc3339_utc_secs(now),
            valid_from: format_rfc3339_utc_secs(now),
            expires_at: format_rfc3339_utc_secs(now + 3600),
            content_sha256: String::new(),
            signing_key_id: "key-a".into(),
            payload: Payload {
                tenants: vec![Tenant {
                    id: "tenant-a".into(),
                    domains: vec![Domain {
                        id: "domain-a".into(),
                        tenant_id: "tenant-a".into(),
                        hostname: "api.a.example".into(),
                        verified_until: format_rfc3339_utc_secs(now + 86400),
                    }],
                    origin_pools: vec![OriginPool {
                        id: "pool-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation: 1,
                        endpoints: vec![Endpoint {
                            id: "endpoint-a".into(),
                            tenant_id: "tenant-a".into(),
                            url: "https://origin.a.example".into(),
                            generation: 1,
                        }],
                    }],
                    policies: vec![Policy {
                        id: "policy-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation: 1,
                        auth_required: true,
                        jwt_issuer: "https://id.a.example".into(),
                        jwt_audience: "a-api".into(),
                        auth_mode: None,
                        api_key_hashes: None,
                        rate_limit_rpm: None,
                        rate_limit_burst: None,
                        rate_limit_fail_mode: None,
                        jwks_keys: None,
                    }],
                    routes: vec![Route {
                        id: "route-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation: 1,
                        domain_id: "domain-a".into(),
                        origin_pool_id: "pool-a".into(),
                        policy_id: "policy-a".into(),
                        path: "/v1".into(),
                        methods: vec!["GET".into()],
                    }],
                }],
            },
            signature: String::new(),
        }
    }

    #[test]
    fn rfc8785_golden_matches_go_canonicalizer() {
        let raw = br#"{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/","literals":[null,true,false]}"#;
        let want = r#"{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}"#;
        let got = String::from_utf8(canonicalize_json(raw, MAX_ARTIFACT_BYTES).unwrap()).unwrap();
        assert_eq!(got, want);
    }

    #[test]
    fn cross_language_go_golden_vector_verifies_identically() {
        let snapshot_json =
            include_bytes!("../../../../internal/configsnapshot/testdata/snapshot-v1.json");
        let pubkey_hex =
            include_str!("../../../../internal/configsnapshot/testdata/snapshot-v1.public-key.hex")
                .trim();
        let signing_input_hex = include_str!(
            "../../../../internal/configsnapshot/testdata/snapshot-v1.signing-input.hex"
        )
        .trim();

        let pubkey_bytes: [u8; 32] = hex_decode_lower(pubkey_hex).unwrap().try_into().unwrap();
        let expected_signing_input = hex_decode_lower(signing_input_hex).unwrap();

        let now = base_clock();
        let trust = TrustStore::from_keys(vec![TrustedKey {
            id: "public-vector-key".into(),
            public_key: pubkey_bytes,
            not_before: now - 3600,
            not_after: now + 86400,
            retired_at: None,
        }])
        .unwrap();

        let env = verify_snapshot(snapshot_json, &trust, "deployment-local", 0, now).unwrap();
        assert_eq!(env.generation, 1);
        assert_eq!(env.signing_key_id, "public-vector-key");
        assert_eq!(env.payload.tenants[0].policies[0].jwt_audience, "a-api");

        let rust_signing_input = envelope_signing_bytes(&env).unwrap();
        assert_eq!(rust_signing_input, expected_signing_input);
    }

    #[test]
    fn negative_snapshot_tampered_expired_replayed_and_malformed_denied() {
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let now = base_clock();
        let pubkey: [u8; 32] = kp.public_key().as_ref().try_into().unwrap();
        let trust = TrustStore::from_keys(vec![TrustedKey {
            id: "key-a".into(),
            public_key: pubkey,
            not_before: now - 3600,
            not_after: now + 86400,
            retired_at: None,
        }])
        .unwrap();

        let raw = sign_envelope_for_test(sample_envelope(now), &kp);
        assert!(verify_snapshot(&raw, &trust, "deployment-local", 0, now).is_ok());

        // Tamper 1 byte in audience
        let tampered = String::from_utf8(raw.clone())
            .unwrap()
            .replace("a-api", "b-api");
        assert_eq!(
            verify_snapshot(tampered.as_bytes(), &trust, "deployment-local", 0, now),
            Err(SnapshotError::Digest)
        );

        // Replay generation
        assert_eq!(
            verify_snapshot(&raw, &trust, "deployment-local", 1, now),
            Err(SnapshotError::Generation)
        );

        // Expired snapshot
        assert_eq!(
            verify_snapshot(&raw, &trust, "deployment-local", 0, now + 3600),
            Err(SnapshotError::Time)
        );

        // Wrong deployment
        assert_eq!(
            verify_snapshot(&raw, &trust, "other-deployment", 0, now),
            Err(SnapshotError::Deployment)
        );

        // Depth > 24 rejected
        let too_deep = format!("{}{}", "[".repeat(25), "]".repeat(25));
        assert_eq!(
            verify_snapshot(too_deep.as_bytes(), &trust, "deployment-local", 0, now),
            Err(SnapshotError::Depth)
        );

        // Duplicate field (including escaped) rejected
        let raw_str = String::from_utf8(raw).unwrap();
        let dup = raw_str.replacen(
            r#""generation":1"#,
            r#""generation":1,"generat\u0069on":1"#,
            1,
        );
        assert_eq!(
            verify_snapshot(dup.as_bytes(), &trust, "deployment-local", 0, now),
            Err(SnapshotError::Malformed)
        );

        // Oversized (> 4 MiB) rejected
        let huge = vec![b' '; MAX_ARTIFACT_BYTES + 1];
        assert_eq!(
            verify_snapshot(&huge, &trust, "deployment-local", 0, now),
            Err(SnapshotError::Size)
        );
    }
}
