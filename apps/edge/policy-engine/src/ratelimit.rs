//! Module 07 bounded-cardinality token-bucket rate limiter with explicit fallback semantics.

use edge_types::snapshot::RateLimitFailMode;
use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

pub const DEFAULT_MAX_BUCKETS: usize = 16_384;
pub const DEFAULT_RPM: u32 = 600;
pub const DEFAULT_BURST: u32 = 60;
const MICRO_SCALE: u128 = 1_000_000;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct RateLimitKey {
    pub tenant_id: String,
    pub route_id: String,
    pub subject: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RateLimitDecision {
    Allowed { remaining: u32 },
    Limited { retry_after_secs: u64 },
    BackendUnavailableDeny,
}

#[derive(Clone, Debug)]
struct Bucket {
    micro_tokens: u128,
    last_refill_ms: u64,
    last_seen_seq: u64,
}

struct LimiterState {
    buckets: HashMap<RateLimitKey, Bucket>,
    seq: u64,
}

/// Thread-safe, bounded-cardinality token bucket rate limiter.
pub struct TokenBucketLimiter {
    max_buckets: usize,
    state: Mutex<LimiterState>,
    local_fallback_alarms: AtomicU64,
}

impl Default for TokenBucketLimiter {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_BUCKETS)
    }
}

impl TokenBucketLimiter {
    pub fn new(max_buckets: usize) -> Self {
        Self {
            max_buckets: max_buckets.max(1),
            state: Mutex::new(LimiterState {
                buckets: HashMap::new(),
                seq: 0,
            }),
            local_fallback_alarms: AtomicU64::new(0),
        }
    }

    pub fn bucket_count(&self) -> usize {
        self.state
            .lock()
            .map(|g| g.buckets.len())
            .unwrap_or_default()
    }

    pub fn local_fallback_alarm_count(&self) -> u64 {
        self.local_fallback_alarms.load(Ordering::Relaxed)
    }

    pub fn check_local(
        &self,
        key: RateLimitKey,
        rpm: u32,
        burst: u32,
        now_ms: u64,
    ) -> RateLimitDecision {
        self.check_with_backend(
            key,
            rpm,
            burst,
            RateLimitFailMode::LocalFallback,
            true,
            now_ms,
        )
    }

    /// Evaluates quota with explicit distributed backend availability & fail-mode handling.
    /// When the distributed backend is unavailable:
    /// - `FailMode::Closed` -> returns `RateLimitDecision::BackendUnavailableDeny` (503).
    /// - `FailMode::LocalFallback` -> increments fallback alarm and applies halved local limits.
    pub fn check_with_backend(
        &self,
        key: RateLimitKey,
        rpm: u32,
        burst: u32,
        fail_mode: RateLimitFailMode,
        backend_available: bool,
        now_ms: u64,
    ) -> RateLimitDecision {
        let (eff_rpm, eff_burst) = if backend_available {
            (rpm.max(1), burst.max(1))
        } else {
            match fail_mode {
                RateLimitFailMode::Closed => return RateLimitDecision::BackendUnavailableDeny,
                RateLimitFailMode::LocalFallback => {
                    self.local_fallback_alarms.fetch_add(1, Ordering::Relaxed);
                    ((rpm / 2).max(1), (burst / 2).max(1))
                }
            }
        };

        let capacity = u128::from(eff_burst) * MICRO_SCALE;
        let refill_per_ms = (u128::from(eff_rpm) * MICRO_SCALE) / 60_000;

        let Ok(mut guard) = self.state.lock() else {
            return RateLimitDecision::BackendUnavailableDeny;
        };
        guard.seq = guard.seq.saturating_add(1);
        let seq = guard.seq;

        if !guard.buckets.contains_key(&key)
            && guard.buckets.len() >= self.max_buckets
            && let Some(evict_key) = guard
                .buckets
                .iter()
                .min_by_key(|(_, b)| b.last_seen_seq)
                .map(|(k, _)| k.clone())
        {
            guard.buckets.remove(&evict_key);
        }

        let bucket = guard.buckets.entry(key).or_insert_with(|| Bucket {
            micro_tokens: capacity,
            last_refill_ms: now_ms,
            last_seen_seq: seq,
        });

        let elapsed_ms = now_ms.saturating_sub(bucket.last_refill_ms);
        if elapsed_ms > 0 {
            let added = u128::from(elapsed_ms).saturating_mul(refill_per_ms);
            bucket.micro_tokens = bucket.micro_tokens.saturating_add(added).min(capacity);
            bucket.last_refill_ms = now_ms;
        }
        bucket.last_seen_seq = seq;

        if bucket.micro_tokens >= MICRO_SCALE {
            bucket.micro_tokens -= MICRO_SCALE;
            let remaining = (bucket.micro_tokens / MICRO_SCALE) as u32;
            RateLimitDecision::Allowed { remaining }
        } else {
            let deficit = MICRO_SCALE - bucket.micro_tokens;
            let rate = refill_per_ms.max(1);
            let wait_ms = deficit.div_ceil(rate);
            let retry_after_secs = (wait_ms.div_ceil(1000) as u64).max(1);
            RateLimitDecision::Limited { retry_after_secs }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(sub: &str) -> RateLimitKey {
        RateLimitKey {
            tenant_id: "tenant-a".into(),
            route_id: "route-a".into(),
            subject: sub.into(),
        }
    }

    #[test]
    fn token_bucket_enforces_burst_refill_and_bounded_cardinality() {
        let limiter = TokenBucketLimiter::new(4);
        let k = key("user-1");
        assert_eq!(
            limiter.check_local(k.clone(), 60, 2, 1000),
            RateLimitDecision::Allowed { remaining: 1 }
        );
        assert_eq!(
            limiter.check_local(k.clone(), 60, 2, 1000),
            RateLimitDecision::Allowed { remaining: 0 }
        );
        assert_eq!(
            limiter.check_local(k.clone(), 60, 2, 1000),
            RateLimitDecision::Limited {
                retry_after_secs: 1
            }
        );
        // After 1 second at 60 rpm (1 req/sec), 1 token refills
        assert_eq!(
            limiter.check_local(k, 60, 2, 2000),
            RateLimitDecision::Allowed { remaining: 0 }
        );

        // Bounded cardinality: inserting 10 distinct subjects never exceeds max_buckets=4
        for i in 0..10 {
            let _ = limiter.check_local(key(&format!("sub-{i}")), 60, 2, 3000 + i);
        }
        assert!(limiter.bucket_count() <= 4);
    }

    #[test]
    fn negative_backend_outage_never_bypasses_quota() {
        let limiter = TokenBucketLimiter::new(16);
        let k = key("user-outage");

        // Fail closed -> 503 deny
        assert_eq!(
            limiter.check_with_backend(k.clone(), 60, 10, RateLimitFailMode::Closed, false, 1000),
            RateLimitDecision::BackendUnavailableDeny
        );

        // Local fallback -> halved burst (10/2 = 5) and increments alarm counter
        for i in 0..5 {
            assert!(matches!(
                limiter.check_with_backend(
                    k.clone(),
                    60,
                    10,
                    RateLimitFailMode::LocalFallback,
                    false,
                    1000
                ),
                RateLimitDecision::Allowed { .. }
            ));
            assert_eq!(limiter.local_fallback_alarm_count(), i + 1);
        }
        assert!(matches!(
            limiter.check_with_backend(k, 60, 10, RateLimitFailMode::LocalFallback, false, 1000),
            RateLimitDecision::Limited { .. }
        ));
    }
}
