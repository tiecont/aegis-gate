//! Module 04 per-endpoint circuit breaker and safe-retry classification.

use std::{collections::HashMap, sync::Mutex};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CircuitState {
    Closed,
    Open,
    HalfOpen,
}

#[derive(Clone, Debug)]
struct EndpointCircuit {
    state: CircuitState,
    consecutive_failures: u32,
    opened_at_ms: u64,
    half_open_in_flight: usize,
}

impl Default for EndpointCircuit {
    fn default() -> Self {
        Self {
            state: CircuitState::Closed,
            consecutive_failures: 0,
            opened_at_ms: 0,
            half_open_in_flight: 0,
        }
    }
}

pub struct CircuitBreaker {
    failure_threshold: u32,
    open_duration_ms: u64,
    half_open_max_probes: usize,
    endpoints: Mutex<HashMap<String, EndpointCircuit>>,
}

impl Default for CircuitBreaker {
    fn default() -> Self {
        Self::new(5, 10_000, 1)
    }
}

impl CircuitBreaker {
    pub fn new(failure_threshold: u32, open_duration_ms: u64, half_open_max_probes: usize) -> Self {
        Self {
            failure_threshold: failure_threshold.max(1),
            open_duration_ms: open_duration_ms.max(1),
            half_open_max_probes: half_open_max_probes.max(1),
            endpoints: Mutex::new(HashMap::new()),
        }
    }

    pub fn allow_request(&self, endpoint_id: &str, now_ms: u64) -> bool {
        let Ok(mut map) = self.endpoints.lock() else {
            return false;
        };
        let ep = map.entry(endpoint_id.to_owned()).or_default();
        match ep.state {
            CircuitState::Closed => true,
            CircuitState::Open => {
                if now_ms >= ep.opened_at_ms.saturating_add(self.open_duration_ms) {
                    ep.state = CircuitState::HalfOpen;
                    ep.half_open_in_flight = 1;
                    true
                } else {
                    false
                }
            }
            CircuitState::HalfOpen => {
                if ep.half_open_in_flight < self.half_open_max_probes {
                    ep.half_open_in_flight += 1;
                    true
                } else {
                    false
                }
            }
        }
    }

    pub fn record_success(&self, endpoint_id: &str) {
        if let Ok(mut map) = self.endpoints.lock() {
            let ep = map.entry(endpoint_id.to_owned()).or_default();
            ep.state = CircuitState::Closed;
            ep.consecutive_failures = 0;
            ep.half_open_in_flight = 0;
        }
    }

    pub fn record_failure(&self, endpoint_id: &str, now_ms: u64) {
        if let Ok(mut map) = self.endpoints.lock() {
            let ep = map.entry(endpoint_id.to_owned()).or_default();
            match ep.state {
                CircuitState::HalfOpen => {
                    ep.state = CircuitState::Open;
                    ep.opened_at_ms = now_ms;
                    ep.half_open_in_flight = 0;
                }
                CircuitState::Closed => {
                    ep.consecutive_failures = ep.consecutive_failures.saturating_add(1);
                    if ep.consecutive_failures >= self.failure_threshold {
                        ep.state = CircuitState::Open;
                        ep.opened_at_ms = now_ms;
                    }
                }
                CircuitState::Open => {
                    ep.opened_at_ms = now_ms;
                }
            }
        }
    }

    pub fn state(&self, endpoint_id: &str, now_ms: u64) -> CircuitState {
        let Ok(map) = self.endpoints.lock() else {
            return CircuitState::Open;
        };
        match map.get(endpoint_id) {
            None => CircuitState::Closed,
            Some(ep) => match ep.state {
                CircuitState::Open
                    if now_ms >= ep.opened_at_ms.saturating_add(self.open_duration_ms) =>
                {
                    CircuitState::HalfOpen
                }
                other => other,
            },
        }
    }
}

/// Only idempotent read/safe methods may be retried across endpoints.
pub fn is_safe_to_retry(method: &str) -> bool {
    matches!(method, "GET" | "HEAD" | "OPTIONS")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn circuit_transitions_closed_open_half_open_closed() {
        let cb = CircuitBreaker::new(2, 5000, 1);
        assert!(cb.allow_request("ep-1", 100));
        cb.record_failure("ep-1", 100);
        assert_eq!(cb.state("ep-1", 100), CircuitState::Closed);
        cb.record_failure("ep-1", 200);
        assert_eq!(cb.state("ep-1", 200), CircuitState::Open);
        assert!(!cb.allow_request("ep-1", 1000));

        // After open duration elapses, allows 1 half-open probe
        assert!(cb.allow_request("ep-1", 5200));
        assert!(!cb.allow_request("ep-1", 5200));
        cb.record_success("ep-1");
        assert_eq!(cb.state("ep-1", 5200), CircuitState::Closed);
    }

    #[test]
    fn safe_retry_allows_only_get_head_options() {
        for m in ["GET", "HEAD", "OPTIONS"] {
            assert!(is_safe_to_retry(m));
        }
        for m in ["POST", "PUT", "PATCH", "DELETE", "CONNECT"] {
            assert!(!is_safe_to_retry(m));
        }
    }
}
