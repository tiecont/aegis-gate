//! Shared RFC 4648 base64/base64url, hex, constant-time, and UTC timestamp utilities.

#[allow(deprecated)]
use ring::constant_time;
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CodecError {
    InvalidBase64,
    InvalidHex,
    InvalidTimestamp,
}

impl fmt::Display for CodecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidBase64 => "invalid base64 encoding",
            Self::InvalidHex => "invalid hex encoding",
            Self::InvalidTimestamp => "invalid UTC RFC3339 timestamp",
        })
    }
}

impl std::error::Error for CodecError {}

const B64_STD_ALPHA: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_URL_ALPHA: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn decode_std_char(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn decode_url_char(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'-' => Some(62),
        b'_' => Some(63),
        _ => None,
    }
}

/// Strict RFC 4648 standard base64 decode (requires `=` padding, rejects non-zero trailing bits).
pub fn base64_decode_strict(input: &str) -> Result<Vec<u8>, CodecError> {
    let bytes = input.as_bytes();
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    if !bytes.len().is_multiple_of(4) {
        return Err(CodecError::InvalidBase64);
    }
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    let (chunks, _) = bytes.as_chunks::<4>();
    let last_idx = chunks.len() - 1;
    for (idx, chunk) in chunks.iter().enumerate() {
        let is_last = idx == last_idx;
        let pad = if chunk[2] == b'=' {
            if !is_last || chunk[3] != b'=' {
                return Err(CodecError::InvalidBase64);
            }
            2
        } else if chunk[3] == b'=' {
            if !is_last {
                return Err(CodecError::InvalidBase64);
            }
            1
        } else {
            0
        };
        let a = decode_std_char(chunk[0]).ok_or(CodecError::InvalidBase64)?;
        let b = decode_std_char(chunk[1]).ok_or(CodecError::InvalidBase64)?;
        match pad {
            0 => {
                let c = decode_std_char(chunk[2]).ok_or(CodecError::InvalidBase64)?;
                let d = decode_std_char(chunk[3]).ok_or(CodecError::InvalidBase64)?;
                out.push((a << 2) | (b >> 4));
                out.push((b << 4) | (c >> 2));
                out.push((c << 6) | d);
            }
            1 => {
                let c = decode_std_char(chunk[2]).ok_or(CodecError::InvalidBase64)?;
                if (c & 0x03) != 0 {
                    return Err(CodecError::InvalidBase64);
                }
                out.push((a << 2) | (b >> 4));
                out.push((b << 4) | (c >> 2));
            }
            2 => {
                if (b & 0x0f) != 0 {
                    return Err(CodecError::InvalidBase64);
                }
                out.push((a << 2) | (b >> 4));
            }
            _ => return Err(CodecError::InvalidBase64),
        }
    }
    Ok(out)
}

/// RFC 4648 standard base64 encode with `=` padding.
pub fn base64_encode(input: &[u8]) -> String {
    encode_with_alphabet(input, B64_STD_ALPHA, true)
}

/// Strict RFC 4648 base64url decode without padding (rejects `=`, whitespace, and non-zero trailing bits).
pub fn base64url_decode_nopad(input: &str) -> Result<Vec<u8>, CodecError> {
    let bytes = input.as_bytes();
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    if bytes.len() % 4 == 1 {
        return Err(CodecError::InvalidBase64);
    }
    let full_chunks = bytes.len() / 4;
    let rem = bytes.len() % 4;
    let mut out = Vec::with_capacity(full_chunks * 3 + rem.saturating_sub(1));
    for chunk in bytes[..full_chunks * 4].as_chunks::<4>().0 {
        let a = decode_url_char(chunk[0]).ok_or(CodecError::InvalidBase64)?;
        let b = decode_url_char(chunk[1]).ok_or(CodecError::InvalidBase64)?;
        let c = decode_url_char(chunk[2]).ok_or(CodecError::InvalidBase64)?;
        let d = decode_url_char(chunk[3]).ok_or(CodecError::InvalidBase64)?;
        out.push((a << 2) | (b >> 4));
        out.push((b << 4) | (c >> 2));
        out.push((c << 6) | d);
    }
    let tail = &bytes[full_chunks * 4..];
    match tail.len() {
        0 => {}
        2 => {
            let a = decode_url_char(tail[0]).ok_or(CodecError::InvalidBase64)?;
            let b = decode_url_char(tail[1]).ok_or(CodecError::InvalidBase64)?;
            if (b & 0x0f) != 0 {
                return Err(CodecError::InvalidBase64);
            }
            out.push((a << 2) | (b >> 4));
        }
        3 => {
            let a = decode_url_char(tail[0]).ok_or(CodecError::InvalidBase64)?;
            let b = decode_url_char(tail[1]).ok_or(CodecError::InvalidBase64)?;
            let c = decode_url_char(tail[2]).ok_or(CodecError::InvalidBase64)?;
            if (c & 0x03) != 0 {
                return Err(CodecError::InvalidBase64);
            }
            out.push((a << 2) | (b >> 4));
            out.push((b << 4) | (c >> 2));
        }
        _ => return Err(CodecError::InvalidBase64),
    }
    Ok(out)
}

/// RFC 4648 base64url encode without padding.
pub fn base64url_encode_nopad(input: &[u8]) -> String {
    encode_with_alphabet(input, B64_URL_ALPHA, false)
}

fn encode_with_alphabet(input: &[u8], alphabet: &[u8; 64], pad: bool) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);
        out.push(alphabet[(b0 >> 2) as usize] as char);
        out.push(alphabet[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(alphabet[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else if pad {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(alphabet[(b2 & 0x3f) as usize] as char);
        } else if pad {
            out.push('=');
        }
    }
    out
}

/// Decode lowercase hexadecimal string into bytes.
pub fn hex_decode_lower(input: &str) -> Result<Vec<u8>, CodecError> {
    let bytes = input.as_bytes();
    if !bytes.len().is_multiple_of(2) {
        return Err(CodecError::InvalidHex);
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.as_chunks::<2>().0 {
        let hi = match pair[0] {
            b'0'..=b'9' => pair[0] - b'0',
            b'a'..=b'f' => pair[0] - b'a' + 10,
            _ => return Err(CodecError::InvalidHex),
        };
        let lo = match pair[1] {
            b'0'..=b'9' => pair[1] - b'0',
            b'a'..=b'f' => pair[1] - b'a' + 10,
            _ => return Err(CodecError::InvalidHex),
        };
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

/// Encode bytes as lowercase hexadecimal string.
pub fn hex_encode_lower(input: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(input.len() * 2);
    for &b in input {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// Constant-time equality comparison using `ring::constant_time::verify_slices_are_equal`.
#[allow(deprecated)]
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    constant_time::verify_slices_are_equal(a, b).is_ok()
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i64, month: u8) -> u8 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, u8, u8) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u8, d as u8)
}

fn parse_digits(bytes: &[u8]) -> Result<i64, CodecError> {
    if bytes.is_empty() || !bytes.iter().all(u8::is_ascii_digit) {
        return Err(CodecError::InvalidTimestamp);
    }
    let s = std::str::from_utf8(bytes).map_err(|_| CodecError::InvalidTimestamp)?;
    s.parse::<i64>().map_err(|_| CodecError::InvalidTimestamp)
}

/// Strictly parses `YYYY-MM-DDTHH:MM:SSZ` UTC timestamps (no fractional seconds, no non-Z offset).
pub fn parse_rfc3339_utc_secs(s: &str) -> Result<i64, CodecError> {
    let b = s.as_bytes();
    if b.len() != 20
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
        || b[19] != b'Z'
    {
        return Err(CodecError::InvalidTimestamp);
    }
    let year = parse_digits(&b[0..4])?;
    let month = parse_digits(&b[5..7])? as u8;
    let day = parse_digits(&b[8..10])? as u8;
    let hour = parse_digits(&b[11..13])?;
    let minute = parse_digits(&b[14..16])?;
    let second = parse_digits(&b[17..19])?;

    if !(1..=12).contains(&month)
        || day < 1
        || day > days_in_month(year, month)
        || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute)
        || !(0..=59).contains(&second)
    {
        return Err(CodecError::InvalidTimestamp);
    }
    let days = days_from_civil(year, i64::from(month), i64::from(day));
    Ok(days * 86_400 + hour * 3600 + minute * 60 + second)
}

/// Formats Unix epoch seconds as `YYYY-MM-DDTHH:MM:SSZ`.
pub fn format_rfc3339_utc_secs(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{min:02}:{sec:02}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_roundtrip_and_strict_rejection() {
        for raw in [b"".as_slice(), b"a", b"ab", b"abc", b"hello world!"] {
            let std_enc = base64_encode(raw);
            assert_eq!(base64_decode_strict(&std_enc).unwrap(), raw);
            let url_enc = base64url_encode_nopad(raw);
            assert_eq!(base64url_decode_nopad(&url_enc).unwrap(), raw);
        }
        // Non-zero unused bits rejected
        assert_eq!(base64_decode_strict("AB=="), Err(CodecError::InvalidBase64));
        assert_eq!(base64url_decode_nopad("AB"), Err(CodecError::InvalidBase64));
        // Padding rejected in nopad url
        assert_eq!(
            base64url_decode_nopad("YQ=="),
            Err(CodecError::InvalidBase64)
        );
        // Missing padding rejected in strict std
        assert_eq!(base64_decode_strict("YQ"), Err(CodecError::InvalidBase64));
    }

    #[test]
    fn rfc3339_utc_roundtrip_and_rejections() {
        let ts = "2026-11-11T00:00:00Z";
        let secs = parse_rfc3339_utc_secs(ts).unwrap();
        assert_eq!(format_rfc3339_utc_secs(secs), ts);
        assert_eq!(parse_rfc3339_utc_secs("1970-01-01T00:00:00Z").unwrap(), 0);
        for bad in [
            "2026-11-11T00:00:00+00:00",
            "2026-11-11T00:00:00.000Z",
            "2026-02-29T00:00:00Z",
            "2026-13-01T00:00:00Z",
            "2026-11-11T24:00:00Z",
            "not-a-timestamp",
        ] {
            assert_eq!(
                parse_rfc3339_utc_secs(bad),
                Err(CodecError::InvalidTimestamp),
                "accepted bad timestamp: {bad}"
            );
        }
    }
}
