//! Structured access logging (secret-redacting) and idempotent usage metering records.

use crate::ContractError;
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};

const MAX_LOG_PATH_LEN: usize = 256;

/// Redacts sensitive header values and credential-bearing strings before logging.
pub fn redact_header_value<'a>(header_name: &str, value: &'a str) -> &'a str {
    let lower = header_name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "authorization"
            | "proxy-authorization"
            | "cookie"
            | "set-cookie"
            | "x-api-key"
            | "x-aegis-api-key"
    ) || contains_sensitive_material(value)
    {
        "[REDACTED]"
    } else {
        value
    }
}

/// Returns true if a string contains bearer/API-key/private-key markers that must never appear in logs.
pub fn contains_sensitive_material(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("bearer ")
        || lower.contains("apikey ")
        || lower.contains("private key")
        || lower.contains("x-api-key")
}

/// Strips query strings and control characters from paths so PII/tokens in queries are never logged.
pub fn sanitize_log_path(raw_path: &str) -> String {
    let path_only = raw_path.split(['?', '#']).next().unwrap_or("/");
    let cleaned: String = path_only
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_LOG_PATH_LEN)
        .collect();
    if cleaned.is_empty() {
        "/".into()
    } else {
        cleaned
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccessLogEntry {
    pub timestamp: String,
    pub request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tenant_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route_id: Option<String>,
    pub method: String,
    pub path: String,
    pub status: u16,
    pub latency_ms: u64,
    pub bytes_in: u64,
    pub bytes_out: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream_id: Option<String>,
    pub decision: String,
    pub config_generation: u64,
}

impl AccessLogEntry {
    pub fn to_json_line(&self) -> Result<String, ContractError> {
        if contains_sensitive_material(&self.path) || contains_sensitive_material(&self.decision) {
            return Err(ContractError::InvalidMessage);
        }
        serde_json::to_string(self).map_err(|_| ContractError::InvalidJson)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UsageRecord {
    pub dedupe_id: String,
    pub tenant_id: String,
    pub route_id: String,
    pub timestamp_unix_secs: u64,
    pub request_count: u64,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub status_class: u16,
    pub config_generation: u64,
}

/// Bounded idempotent usage ledger ensuring duplicate `dedupe_id` submissions are counted once.
pub struct UsageLedger {
    max_entries: usize,
    seen: HashSet<String>,
    order: VecDeque<String>,
    records: Vec<UsageRecord>,
}

impl UsageLedger {
    pub fn new(max_entries: usize) -> Self {
        let cap = max_entries.max(1);
        Self {
            max_entries: cap,
            seen: HashSet::new(),
            order: VecDeque::with_capacity(cap),
            records: Vec::new(),
        }
    }

    /// Records a usage event if `dedupe_id` has not already been seen; returns `true` if newly accepted.
    pub fn record(&mut self, entry: UsageRecord) -> bool {
        if entry.dedupe_id.is_empty() || !self.seen.insert(entry.dedupe_id.clone()) {
            return false;
        }
        if self.order.len() >= self.max_entries
            && let Some(oldest) = self.order.pop_front()
        {
            self.seen.remove(&oldest);
        }
        self.order.push_back(entry.dedupe_id.clone());
        self.records.push(entry);
        true
    }

    pub fn records(&self) -> &[UsageRecord] {
        &self.records
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn access_log_redacts_secrets_and_strips_queries() {
        assert_eq!(
            redact_header_value("Authorization", "Bearer tok"),
            "[REDACTED]"
        );
        assert_eq!(redact_header_value("Cookie", "sid=123"), "[REDACTED]");
        assert_eq!(redact_header_value("X-API-Key", "secret-k"), "[REDACTED]");
        assert_eq!(
            redact_header_value("X-Custom", "-----BEGIN PRIVATE KEY-----"),
            "[REDACTED]"
        );
        assert_eq!(redact_header_value("X-Request-Id", "abc"), "abc");

        assert_eq!(
            sanitize_log_path("/v1/users?token=secret#frag"),
            "/v1/users"
        );

        let entry = AccessLogEntry {
            timestamp: "2026-11-11T00:00:00Z".into(),
            request_id: "e750f9a4-f82a-4d65-9f9d-526ec3604caa".into(),
            tenant_id: Some("tenant-a".into()),
            route_id: Some("route-a".into()),
            method: "GET".into(),
            path: sanitize_log_path("/v1/items?secret=123"),
            status: 200,
            latency_ms: 4,
            bytes_in: 0,
            bytes_out: 128,
            upstream_id: Some("endpoint-a".into()),
            decision: "allow".into(),
            config_generation: 1,
        };
        let line = entry.to_json_line().unwrap();
        assert!(!line.contains("secret=123"));
        assert!(!line.contains("Authorization"));
    }

    #[test]
    fn usage_ledger_deduplicates_by_dedupe_id() {
        let mut ledger = UsageLedger::new(16);
        let rec = UsageRecord {
            dedupe_id: "tenant-a:e750f9a4-f82a-4d65-9f9d-526ec3604caa".into(),
            tenant_id: "tenant-a".into(),
            route_id: "route-a".into(),
            timestamp_unix_secs: 1_794_355_200,
            request_count: 1,
            bytes_in: 100,
            bytes_out: 200,
            status_class: 200,
            config_generation: 1,
        };
        assert!(ledger.record(rec.clone()));
        assert!(!ledger.record(rec));
        assert_eq!(ledger.records().len(), 1);
    }
}
