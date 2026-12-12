//! Module 06 fail-closed authentication and authorization (JWT RS256/ES256/EdDSA & API key).

use edge_types::codec::{
    base64url_decode_nopad, constant_time_eq, hex_decode_lower, hex_encode_lower,
};
use edge_types::snapshot::{AuthMode, JwkKey, Policy};
use ring::{
    digest,
    signature::{
        ECDSA_P256_SHA256_FIXED, ED25519, RSA_PKCS1_2048_8192_SHA256, RsaPublicKeyComponents,
        UnparsedPublicKey,
    },
};
use serde::Deserialize;

pub const DEFAULT_CLOCK_SKEW_SECS: i64 = 30;
const MAX_TOKEN_BYTES: usize = 16 * 1024;
const MAX_API_KEY_BYTES: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthenticatedBy {
    Jwt,
    ApiKey,
    JwtAndApiKey,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthIdentity {
    pub tenant_id: String,
    pub subject: String,
    pub method: AuthenticatedBy,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthDenyReason {
    MissingCredentials,
    InvalidHeader,
    MalformedToken,
    UntrustedAlgorithm,
    UnknownKeyId,
    InvalidSignature,
    ExpiredToken,
    TokenNotYetValid,
    InvalidIssuer,
    InvalidAudience,
    InvalidApiKey,
    PolicyMisconfigured,
}

impl AuthDenyReason {
    pub fn http_status(self) -> u16 {
        match self {
            Self::InvalidIssuer | Self::InvalidAudience | Self::PolicyMisconfigured => 403,
            _ => 401,
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::MissingCredentials => "missing_credentials",
            Self::InvalidHeader => "invalid_auth_header",
            Self::MalformedToken => "malformed_token",
            Self::UntrustedAlgorithm => "untrusted_algorithm",
            Self::UnknownKeyId => "unknown_key_id",
            Self::InvalidSignature => "invalid_signature",
            Self::ExpiredToken => "token_expired",
            Self::TokenNotYetValid => "token_not_yet_valid",
            Self::InvalidIssuer => "invalid_issuer",
            Self::InvalidAudience => "invalid_audience",
            Self::InvalidApiKey => "invalid_api_key",
            Self::PolicyMisconfigured => "policy_misconfigured",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct JwtHeader {
    alg: String,
    #[serde(default)]
    kid: Option<String>,
    #[serde(default)]
    typ: Option<String>,
    #[serde(default)]
    cty: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum AudienceClaim {
    Single(String),
    Multi(Vec<String>),
}

#[derive(Deserialize)]
struct JwtClaims {
    #[serde(default)]
    iss: Option<String>,
    #[serde(default)]
    aud: Option<AudienceClaim>,
    #[serde(default)]
    exp: Option<i64>,
    #[serde(default)]
    nbf: Option<i64>,
    #[serde(default)]
    iat: Option<i64>,
    #[serde(default)]
    sub: Option<String>,
}

struct ExtractedCredentials<'a> {
    bearer_token: Option<&'a str>,
    api_key: Option<&'a str>,
}

fn extract_credentials<'a>(
    headers: &[(&'a str, &'a str)],
) -> Result<ExtractedCredentials<'a>, AuthDenyReason> {
    let mut bearer_token: Option<&'a str> = None;
    let mut auth_api_key: Option<&'a str> = None;
    let mut header_api_key: Option<&'a str> = None;
    let mut auth_header_count: usize = 0;
    let mut api_key_header_count: usize = 0;

    for &(name, value) in headers {
        if name.eq_ignore_ascii_case("authorization") {
            auth_header_count += 1;
            if auth_header_count > 1 {
                return Err(AuthDenyReason::InvalidHeader);
            }
            let trimmed = value.trim();
            if let Some((scheme, rest)) = trimmed.split_once(' ') {
                if scheme.eq_ignore_ascii_case("bearer") {
                    let tok = rest.trim();
                    if tok.is_empty()
                        || tok.len() > MAX_TOKEN_BYTES
                        || tok.chars().any(char::is_whitespace)
                    {
                        return Err(AuthDenyReason::MalformedToken);
                    }
                    bearer_token = Some(tok);
                } else if scheme.eq_ignore_ascii_case("apikey") {
                    let key = rest.trim();
                    if key.is_empty() || key.len() > MAX_API_KEY_BYTES {
                        return Err(AuthDenyReason::InvalidApiKey);
                    }
                    auth_api_key = Some(key);
                } else {
                    return Err(AuthDenyReason::InvalidHeader);
                }
            } else {
                return Err(AuthDenyReason::InvalidHeader);
            }
        } else if name.eq_ignore_ascii_case("x-api-key") {
            api_key_header_count += 1;
            if api_key_header_count > 1 {
                return Err(AuthDenyReason::InvalidHeader);
            }
            let key = value.trim();
            if key.is_empty() || key.len() > MAX_API_KEY_BYTES {
                return Err(AuthDenyReason::InvalidApiKey);
            }
            header_api_key = Some(key);
        }
    }

    let api_key = match (header_api_key, auth_api_key) {
        (Some(a), Some(b)) if a != b => return Err(AuthDenyReason::InvalidHeader),
        (Some(a), _) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };

    Ok(ExtractedCredentials {
        bearer_token,
        api_key,
    })
}

fn verify_jwt_signature(
    alg: &str,
    jwk: &JwkKey,
    signing_input: &[u8],
    sig: &[u8],
) -> Result<(), AuthDenyReason> {
    if let Some(u) = &jwk.key_use
        && u != "sig"
    {
        return Err(AuthDenyReason::UnknownKeyId);
    }
    if jwk.alg != alg {
        return Err(AuthDenyReason::UntrustedAlgorithm);
    }
    match alg {
        "EdDSA" => {
            if jwk.kty != "OKP" || jwk.crv.as_deref() != Some("Ed25519") || sig.len() != 64 {
                return Err(AuthDenyReason::InvalidSignature);
            }
            let x = jwk
                .x
                .as_deref()
                .ok_or(AuthDenyReason::PolicyMisconfigured)?;
            let pub_bytes =
                base64url_decode_nopad(x).map_err(|_| AuthDenyReason::PolicyMisconfigured)?;
            if pub_bytes.len() != 32 {
                return Err(AuthDenyReason::PolicyMisconfigured);
            }
            UnparsedPublicKey::new(&ED25519, &pub_bytes)
                .verify(signing_input, sig)
                .map_err(|_| AuthDenyReason::InvalidSignature)
        }
        "ES256" => {
            if jwk.kty != "EC" || jwk.crv.as_deref() != Some("P-256") || sig.len() != 64 {
                return Err(AuthDenyReason::InvalidSignature);
            }
            let x = jwk
                .x
                .as_deref()
                .ok_or(AuthDenyReason::PolicyMisconfigured)?;
            let y = jwk
                .y
                .as_deref()
                .ok_or(AuthDenyReason::PolicyMisconfigured)?;
            let xb = base64url_decode_nopad(x).map_err(|_| AuthDenyReason::PolicyMisconfigured)?;
            let yb = base64url_decode_nopad(y).map_err(|_| AuthDenyReason::PolicyMisconfigured)?;
            if xb.len() != 32 || yb.len() != 32 {
                return Err(AuthDenyReason::PolicyMisconfigured);
            }
            let mut point = Vec::with_capacity(65);
            point.push(0x04);
            point.extend_from_slice(&xb);
            point.extend_from_slice(&yb);
            UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &point)
                .verify(signing_input, sig)
                .map_err(|_| AuthDenyReason::InvalidSignature)
        }
        "RS256" => {
            if jwk.kty != "RSA" {
                return Err(AuthDenyReason::InvalidSignature);
            }
            let n_b64 = jwk
                .n
                .as_deref()
                .ok_or(AuthDenyReason::PolicyMisconfigured)?;
            let e_b64 = jwk
                .e
                .as_deref()
                .ok_or(AuthDenyReason::PolicyMisconfigured)?;
            let n =
                base64url_decode_nopad(n_b64).map_err(|_| AuthDenyReason::PolicyMisconfigured)?;
            let e =
                base64url_decode_nopad(e_b64).map_err(|_| AuthDenyReason::PolicyMisconfigured)?;
            if n.len() < 256 || e.is_empty() {
                return Err(AuthDenyReason::PolicyMisconfigured);
            }
            let rsa = RsaPublicKeyComponents { n: &n, e: &e };
            rsa.verify(&RSA_PKCS1_2048_8192_SHA256, signing_input, sig)
                .map_err(|_| AuthDenyReason::InvalidSignature)
        }
        _ => Err(AuthDenyReason::UntrustedAlgorithm),
    }
}

fn verify_jwt(policy: &Policy, token: &str, now_unix_secs: i64) -> Result<String, AuthDenyReason> {
    let mut parts = token.split('.');
    let h_b64 = parts.next().ok_or(AuthDenyReason::MalformedToken)?;
    let p_b64 = parts.next().ok_or(AuthDenyReason::MalformedToken)?;
    let s_b64 = parts.next().ok_or(AuthDenyReason::MalformedToken)?;
    if parts.next().is_some() || h_b64.is_empty() || p_b64.is_empty() || s_b64.is_empty() {
        return Err(AuthDenyReason::MalformedToken);
    }

    let header_bytes = base64url_decode_nopad(h_b64).map_err(|_| AuthDenyReason::MalformedToken)?;
    let header: JwtHeader =
        serde_json::from_slice(&header_bytes).map_err(|_| AuthDenyReason::MalformedToken)?;

    if let Some(typ) = &header.typ
        && !typ.eq_ignore_ascii_case("JWT")
        && !typ.eq_ignore_ascii_case("application/jwt")
    {
        return Err(AuthDenyReason::MalformedToken);
    }
    let _ = &header.cty;

    if !matches!(header.alg.as_str(), "RS256" | "ES256" | "EdDSA") {
        return Err(AuthDenyReason::UntrustedAlgorithm);
    }
    let kid = header
        .kid
        .as_deref()
        .filter(|k| !k.is_empty())
        .ok_or(AuthDenyReason::UnknownKeyId)?;

    let keys = policy
        .jwks_keys
        .as_deref()
        .filter(|k| !k.is_empty())
        .ok_or(AuthDenyReason::PolicyMisconfigured)?;
    let jwk = keys
        .iter()
        .find(|k| k.kid == kid)
        .ok_or(AuthDenyReason::UnknownKeyId)?;

    let sig_bytes = base64url_decode_nopad(s_b64).map_err(|_| AuthDenyReason::InvalidSignature)?;
    let signing_input_len = h_b64.len() + 1 + p_b64.len();
    let signing_input = &token.as_bytes()[..signing_input_len];
    verify_jwt_signature(&header.alg, jwk, signing_input, &sig_bytes)?;

    let claims_bytes = base64url_decode_nopad(p_b64).map_err(|_| AuthDenyReason::MalformedToken)?;
    let claims: JwtClaims =
        serde_json::from_slice(&claims_bytes).map_err(|_| AuthDenyReason::MalformedToken)?;

    let iss = claims.iss.as_deref().ok_or(AuthDenyReason::InvalidIssuer)?;
    if iss != policy.jwt_issuer {
        return Err(AuthDenyReason::InvalidIssuer);
    }
    let aud_ok = match &claims.aud {
        Some(AudienceClaim::Single(s)) => s == &policy.jwt_audience,
        Some(AudienceClaim::Multi(list)) => list.iter().any(|s| s == &policy.jwt_audience),
        None => false,
    };
    if !aud_ok {
        return Err(AuthDenyReason::InvalidAudience);
    }
    let exp = claims.exp.ok_or(AuthDenyReason::ExpiredToken)?;
    if now_unix_secs >= exp + DEFAULT_CLOCK_SKEW_SECS {
        return Err(AuthDenyReason::ExpiredToken);
    }
    if let Some(nbf) = claims.nbf
        && now_unix_secs + DEFAULT_CLOCK_SKEW_SECS < nbf
    {
        return Err(AuthDenyReason::TokenNotYetValid);
    }
    if let Some(iat) = claims.iat
        && iat > exp
    {
        return Err(AuthDenyReason::MalformedToken);
    }
    if let Some(sub) = &claims.sub {
        if sub.is_empty() || sub.len() > 256 || sub.chars().any(char::is_control) {
            return Err(AuthDenyReason::MalformedToken);
        }
        Ok(sub.clone())
    } else {
        Ok(format!("kid:{kid}"))
    }
}

fn verify_api_key(policy: &Policy, key: &str) -> Result<String, AuthDenyReason> {
    let configured = policy
        .api_key_hashes
        .as_deref()
        .filter(|h| !h.is_empty())
        .ok_or(AuthDenyReason::PolicyMisconfigured)?;
    let presented = digest::digest(&digest::SHA256, key.as_bytes());
    let presented_bytes = presented.as_ref();

    let mut matched = false;
    for hex_hash in configured {
        if let Ok(expected_bytes) = hex_decode_lower(hex_hash)
            && expected_bytes.len() == 32
            && constant_time_eq(presented_bytes, &expected_bytes)
        {
            matched = true;
        }
    }
    if !matched {
        return Err(AuthDenyReason::InvalidApiKey);
    }
    let hex = hex_encode_lower(presented_bytes);
    Ok(format!("apikey:{}", &hex[..16]))
}

/// Fail-closed request authentication against a verified `Policy`.
pub fn authenticate_request(
    policy: &Policy,
    headers: &[(&str, &str)],
    now_unix_secs: i64,
) -> Result<AuthIdentity, AuthDenyReason> {
    if !policy.auth_required {
        return Err(AuthDenyReason::PolicyMisconfigured);
    }
    let creds = extract_credentials(headers)?;
    let mode = policy.auth_mode.unwrap_or(AuthMode::Jwt);

    match mode {
        AuthMode::Jwt => {
            let tok = creds
                .bearer_token
                .ok_or(AuthDenyReason::MissingCredentials)?;
            let subject = verify_jwt(policy, tok, now_unix_secs)?;
            Ok(AuthIdentity {
                tenant_id: policy.tenant_id.clone(),
                subject,
                method: AuthenticatedBy::Jwt,
            })
        }
        AuthMode::ApiKey => {
            let key = creds.api_key.ok_or(AuthDenyReason::MissingCredentials)?;
            let subject = verify_api_key(policy, key)?;
            Ok(AuthIdentity {
                tenant_id: policy.tenant_id.clone(),
                subject,
                method: AuthenticatedBy::ApiKey,
            })
        }
        AuthMode::JwtOrApiKey => match (creds.bearer_token, creds.api_key) {
            (Some(tok), Some(key)) => {
                let jwt_sub = verify_jwt(policy, tok, now_unix_secs)?;
                let _ = verify_api_key(policy, key)?;
                Ok(AuthIdentity {
                    tenant_id: policy.tenant_id.clone(),
                    subject: jwt_sub,
                    method: AuthenticatedBy::JwtAndApiKey,
                })
            }
            (Some(tok), None) => {
                let subject = verify_jwt(policy, tok, now_unix_secs)?;
                Ok(AuthIdentity {
                    tenant_id: policy.tenant_id.clone(),
                    subject,
                    method: AuthenticatedBy::Jwt,
                })
            }
            (None, Some(key)) => {
                let subject = verify_api_key(policy, key)?;
                Ok(AuthIdentity {
                    tenant_id: policy.tenant_id.clone(),
                    subject,
                    method: AuthenticatedBy::ApiKey,
                })
            }
            (None, None) => Err(AuthDenyReason::MissingCredentials),
        },
        AuthMode::JwtAndApiKey => {
            let tok = creds
                .bearer_token
                .ok_or(AuthDenyReason::MissingCredentials)?;
            let key = creds.api_key.ok_or(AuthDenyReason::MissingCredentials)?;
            let subject = verify_jwt(policy, tok, now_unix_secs)?;
            let _ = verify_api_key(policy, key)?;
            Ok(AuthIdentity {
                tenant_id: policy.tenant_id.clone(),
                subject,
                method: AuthenticatedBy::JwtAndApiKey,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use edge_types::codec::base64url_encode_nopad;
    use ring::rand::SystemRandom;
    use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, Ed25519KeyPair, KeyPair};

    fn base_policy(jwks: Vec<JwkKey>, api_hashes: Option<Vec<String>>, mode: AuthMode) -> Policy {
        Policy {
            id: "pol-a".into(),
            tenant_id: "tenant-a".into(),
            generation: 1,
            auth_required: true,
            jwt_issuer: "https://id.a.example".into(),
            jwt_audience: "a-api".into(),
            auth_mode: Some(mode),
            api_key_hashes: api_hashes,
            rate_limit_rpm: None,
            rate_limit_burst: None,
            rate_limit_fail_mode: None,
            jwks_keys: Some(jwks),
        }
    }

    fn sign_eddsa_jwt(kp: &Ed25519KeyPair, kid: &str, claims_json: &str) -> String {
        let header = format!(r#"{{"alg":"EdDSA","kid":"{kid}","typ":"JWT"}}"#);
        let h = base64url_encode_nopad(header.as_bytes());
        let p = base64url_encode_nopad(claims_json.as_bytes());
        let msg = format!("{h}.{p}");
        let sig = kp.sign(msg.as_bytes());
        let s = base64url_encode_nopad(sig.as_ref());
        format!("{msg}.{s}")
    }

    fn sign_es256_jwt(
        kp: &EcdsaKeyPair,
        rng: &SystemRandom,
        kid: &str,
        claims_json: &str,
    ) -> String {
        let header = format!(r#"{{"alg":"ES256","kid":"{kid}","typ":"JWT"}}"#);
        let h = base64url_encode_nopad(header.as_bytes());
        let p = base64url_encode_nopad(claims_json.as_bytes());
        let msg = format!("{h}.{p}");
        let sig = kp.sign(rng, msg.as_bytes()).unwrap();
        let s = base64url_encode_nopad(sig.as_ref());
        format!("{msg}.{s}")
    }

    #[test]
    fn eddsa_and_es256_jwt_verify_successfully() {
        let rng = SystemRandom::new();
        let ed_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let ed_kp = Ed25519KeyPair::from_pkcs8(ed_pkcs8.as_ref()).unwrap();
        let ed_jwk = JwkKey {
            kid: "ed-1".into(),
            kty: "OKP".into(),
            alg: "EdDSA".into(),
            crv: Some("Ed25519".into()),
            x: Some(base64url_encode_nopad(ed_kp.public_key().as_ref())),
            y: None,
            n: None,
            e: None,
            key_use: Some("sig".into()),
        };

        let ec_pkcs8 =
            EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let ec_kp =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, ec_pkcs8.as_ref(), &rng)
                .unwrap();
        let ec_pub = ec_kp.public_key().as_ref();
        assert_eq!(ec_pub.len(), 65);
        let ec_jwk = JwkKey {
            kid: "ec-1".into(),
            kty: "EC".into(),
            alg: "ES256".into(),
            crv: Some("P-256".into()),
            x: Some(base64url_encode_nopad(&ec_pub[1..33])),
            y: Some(base64url_encode_nopad(&ec_pub[33..65])),
            n: None,
            e: None,
            key_use: Some("sig".into()),
        };

        let policy = base_policy(vec![ed_jwk, ec_jwk], None, AuthMode::Jwt);
        let now = 1_794_355_200;
        let claims = format!(
            r#"{{"iss":"https://id.a.example","aud":"a-api","sub":"user-123","nbf":{},"exp":{}}}"#,
            now - 10,
            now + 600
        );

        let ed_tok = sign_eddsa_jwt(&ed_kp, "ed-1", &claims);
        let ed_hdr = format!("Bearer {ed_tok}");
        let id = authenticate_request(&policy, &[("Authorization", &ed_hdr)], now).unwrap();
        assert_eq!(id.subject, "user-123");
        assert_eq!(id.tenant_id, "tenant-a");

        let ec_tok = sign_es256_jwt(&ec_kp, &rng, "ec-1", &claims);
        let ec_hdr = format!("Bearer {ec_tok}");
        let id2 = authenticate_request(&policy, &[("Authorization", &ec_hdr)], now).unwrap();
        assert_eq!(id2.subject, "user-123");
    }

    #[test]
    fn negative_forged_alg_none_expired_and_wrong_claims_jwt_denied() {
        let rng = SystemRandom::new();
        let ed_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let ed_kp = Ed25519KeyPair::from_pkcs8(ed_pkcs8.as_ref()).unwrap();
        let other_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let other_kp = Ed25519KeyPair::from_pkcs8(other_pkcs8.as_ref()).unwrap();
        let ed_jwk = JwkKey {
            kid: "ed-1".into(),
            kty: "OKP".into(),
            alg: "EdDSA".into(),
            crv: Some("Ed25519".into()),
            x: Some(base64url_encode_nopad(ed_kp.public_key().as_ref())),
            y: None,
            n: None,
            e: None,
            key_use: None,
        };
        let policy = base_policy(vec![ed_jwk], None, AuthMode::Jwt);
        let now = 1_794_355_200;

        // Missing credentials
        assert_eq!(
            authenticate_request(&policy, &[], now),
            Err(AuthDenyReason::MissingCredentials)
        );

        // alg: none
        let none_h = base64url_encode_nopad(br#"{"alg":"none","kid":"ed-1"}"#);
        let p = base64url_encode_nopad(
            format!(
                r#"{{"iss":"https://id.a.example","aud":"a-api","exp":{}}}"#,
                now + 600
            )
            .as_bytes(),
        );
        let none_tok = format!("Bearer {none_h}.{p}.ZmFrZQ");
        assert_eq!(
            authenticate_request(&policy, &[("authorization", &none_tok)], now),
            Err(AuthDenyReason::UntrustedAlgorithm)
        );

        // HS256 rejected
        let hs_h = base64url_encode_nopad(br#"{"alg":"HS256","kid":"ed-1"}"#);
        let hs_tok = format!("Bearer {hs_h}.{p}.ZmFrZQ");
        assert_eq!(
            authenticate_request(&policy, &[("authorization", &hs_tok)], now),
            Err(AuthDenyReason::UntrustedAlgorithm)
        );

        // Forged signature (signed with wrong key)
        let valid_claims = format!(
            r#"{{"iss":"https://id.a.example","aud":"a-api","sub":"u1","exp":{}}}"#,
            now + 600
        );
        let forged_tok = format!(
            "Bearer {}",
            sign_eddsa_jwt(&other_kp, "ed-1", &valid_claims)
        );
        assert_eq!(
            authenticate_request(&policy, &[("authorization", &forged_tok)], now),
            Err(AuthDenyReason::InvalidSignature)
        );

        // Expired token
        let expired_claims = format!(
            r#"{{"iss":"https://id.a.example","aud":"a-api","sub":"u1","exp":{}}}"#,
            now - 120
        );
        let exp_tok = format!("Bearer {}", sign_eddsa_jwt(&ed_kp, "ed-1", &expired_claims));
        assert_eq!(
            authenticate_request(&policy, &[("authorization", &exp_tok)], now),
            Err(AuthDenyReason::ExpiredToken)
        );

        // Wrong issuer
        let bad_iss = format!(
            r#"{{"iss":"https://evil.example","aud":"a-api","sub":"u1","exp":{}}}"#,
            now + 600
        );
        let bad_iss_tok = format!("Bearer {}", sign_eddsa_jwt(&ed_kp, "ed-1", &bad_iss));
        assert_eq!(
            authenticate_request(&policy, &[("authorization", &bad_iss_tok)], now),
            Err(AuthDenyReason::InvalidIssuer)
        );

        // Wrong audience
        let bad_aud = format!(
            r#"{{"iss":"https://id.a.example","aud":"b-api","sub":"u1","exp":{}}}"#,
            now + 600
        );
        let bad_aud_tok = format!("Bearer {}", sign_eddsa_jwt(&ed_kp, "ed-1", &bad_aud));
        assert_eq!(
            authenticate_request(&policy, &[("authorization", &bad_aud_tok)], now),
            Err(AuthDenyReason::InvalidAudience)
        );
    }

    #[test]
    fn api_key_constant_time_verification_and_negative_denials() {
        let key = ["lab", "only", "credential", "sample"].join("-");
        let hash = hex_encode_lower(digest::digest(&digest::SHA256, key.as_bytes()).as_ref());
        let policy = base_policy(vec![], Some(vec![hash]), AuthMode::ApiKey);
        let now = 1_794_355_200;

        let id = authenticate_request(&policy, &[("X-API-Key", &key)], now).unwrap();
        assert!(id.subject.starts_with("apikey:"));
        assert!(!id.subject.contains(&key));

        let api_auth = format!("ApiKey {key}");
        assert!(authenticate_request(&policy, &[("Authorization", &api_auth)], now).is_ok());

        // Negative: invalid key, missing key, conflicting headers
        assert_eq!(
            authenticate_request(&policy, &[("X-API-Key", "wrong-key")], now),
            Err(AuthDenyReason::InvalidApiKey)
        );
        assert_eq!(
            authenticate_request(&policy, &[], now),
            Err(AuthDenyReason::MissingCredentials)
        );
        assert_eq!(
            authenticate_request(
                &policy,
                &[("X-API-Key", &key), ("Authorization", "ApiKey other")],
                now
            ),
            Err(AuthDenyReason::InvalidHeader)
        );
    }

    #[test]
    fn rs256_jwt_verifies_and_tamper_fails() {
        let rsa_jwk = JwkKey {
            kid: "rsa-1".into(),
            kty: "RSA".into(),
            alg: "RS256".into(),
            crv: None,
            x: None,
            y: None,
            n: Some("0DjcgtJg5zEwWLXrf35miUh3KHvOsPQxZCkggNQifqXaMZoHjIzO16NNEdDpYzBgstDphcpyiOE_QIcu_VzZCnsIHuFsmhTjpRp2n7A6sVix2cr8lyL6LJ9uSzCTChDi-18jj3LXyon7RYewlcgCIDg57iPBLXbEZa_xsRi3B_4a82FyCKfS4jR2f_aupXnpDi_gAHrOEmGgCs8f_mQBZQNHeCdSrU74VJuzHMkybHiMsJU15I15U1DLDx-YSnF2Qi9L5yIDCkeGBrshugvFUoP3be70G00EtMeoQGRb7XXf6vqLAsV7BPsYWwdargo3CfrbKc1hzgdq5jUBksjRxQ".into()),
            e: Some("AQAB".into()),
            key_use: Some("sig".into()),
        };
        let sig = "QCYMRZE0Kvan-kJfQkAY4hEGibo3FAWUmDV7vZJw6Mb4izTgTHgX_x-meaMh1lD4wJlq3P_w4pfVwGUBWh0cbECrs2L7vJlC2P6OcIPhyBLCpItsklHWzv5PwPQArbn6sC5KQHBBjmlaR25zxbDoBzKimosTln_wud4W-cznFCsJwQ1vQPqI2FnC-L2rsw6A4wxmzkUkWnDsyswPQ9hEedhQ9MhtrIn_lumaiU259wW2M2Yli9F_zZaPkxCtCegeIu6xCK5nVF7Qzt6EC9WHoKGNhndJS3xBI1N9w50LYhbZYDgSInvXbUYpVoovl_7vfl4V-uAUVL8Lk3oAwe8bOA";
        let h = base64url_encode_nopad(br#"{"alg":"RS256","kid":"rsa-1","typ":"JWT"}"#);
        let p = base64url_encode_nopad(
            br#"{"iss":"https://id.a.example","aud":"a-api","sub":"rsa-user","exp":4102444800}"#,
        );
        let auth_hdr = format!("Bearer {h}.{p}.{sig}");
        let policy = base_policy(vec![rsa_jwk], None, AuthMode::Jwt);
        let now = 1_794_355_200;

        let id = authenticate_request(&policy, &[("Authorization", &auth_hdr)], now).unwrap();
        assert_eq!(id.subject, "rsa-user");

        // Tamper claims -> InvalidSignature
        let p_tampered = base64url_encode_nopad(
            br#"{"iss":"https://id.a.example","aud":"a-api","sub":"admin","exp":4102444800}"#,
        );
        let bad_hdr = format!("Bearer {h}.{p_tampered}.{sig}");
        assert_eq!(
            authenticate_request(&policy, &[("Authorization", &bad_hdr)], now),
            Err(AuthDenyReason::InvalidSignature)
        );
    }
}
