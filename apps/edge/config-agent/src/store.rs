//! Atomic signed configuration snapshot store with last-known-good (LKG) retention.

use arc_swap::ArcSwap;
use edge_types::Generation;
use edge_types::snapshot::{Envelope, SnapshotError, TrustStore, verify_snapshot};
use std::{
    fmt,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
};

#[derive(Clone, Debug)]
pub struct ActiveSnapshot {
    pub envelope: Envelope,
    pub generation: Generation,
    pub verified_at_unix_secs: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapshotReloadError {
    Verification(SnapshotError),
    InvalidGeneration,
}

impl SnapshotReloadError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Verification(e) => e.code(),
            Self::InvalidGeneration => "generation",
        }
    }
}

impl fmt::Display for SnapshotReloadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

impl std::error::Error for SnapshotReloadError {}

/// Atomically stores the active verified snapshot and retains LKG whenever a reload fails.
pub struct AtomicSnapshotStore {
    active: ArcSwap<Option<ActiveSnapshot>>,
    lkg_preserved: AtomicU64,
    rejected_reloads: AtomicU64,
}

impl Default for AtomicSnapshotStore {
    fn default() -> Self {
        Self::new()
    }
}

impl AtomicSnapshotStore {
    pub fn new() -> Self {
        Self {
            active: ArcSwap::from_pointee(None),
            lkg_preserved: AtomicU64::new(0),
            rejected_reloads: AtomicU64::new(0),
        }
    }

    pub fn current(&self) -> Option<ActiveSnapshot> {
        self.active.load().as_ref().clone()
    }

    pub fn current_arc(&self) -> Arc<Option<ActiveSnapshot>> {
        self.active.load_full()
    }

    pub fn generation(&self) -> u64 {
        self.active
            .load()
            .as_ref()
            .as_ref()
            .map_or(0, |s| s.generation.get())
    }

    pub fn lkg_preserved_count(&self) -> u64 {
        self.lkg_preserved.load(Ordering::Relaxed)
    }

    pub fn rejected_reload_count(&self) -> u64 {
        self.rejected_reloads.load(Ordering::Relaxed)
    }

    /// Verifies candidate bytes against `trust` and `deployment_id`, atomically swapping on success
    /// or retaining LKG and incrementing counters on failure.
    pub fn apply_candidate(
        &self,
        raw: &[u8],
        trust: &TrustStore,
        deployment_id: &str,
        now_unix_secs: i64,
    ) -> Result<u64, SnapshotReloadError> {
        let min_generation = self.generation();
        match verify_snapshot(raw, trust, deployment_id, min_generation, now_unix_secs) {
            Ok(envelope) => {
                let Ok(generation) = Generation::new(envelope.generation) else {
                    self.record_rejection(min_generation > 0);
                    return Err(SnapshotReloadError::InvalidGeneration);
                };
                if let Some(prev) = self.active.load().as_ref().as_ref()
                    && generation.require_newer_than(prev.generation).is_err()
                {
                    self.record_rejection(true);
                    return Err(SnapshotReloadError::InvalidGeneration);
                }
                let next = ActiveSnapshot {
                    envelope,
                    generation,
                    verified_at_unix_secs: now_unix_secs,
                };
                self.active.store(Arc::new(Some(next)));
                Ok(generation.get())
            }
            Err(err) => {
                self.record_rejection(min_generation > 0);
                Err(SnapshotReloadError::Verification(err))
            }
        }
    }

    fn record_rejection(&self, had_lkg: bool) {
        self.rejected_reloads.fetch_add(1, Ordering::Relaxed);
        if had_lkg {
            self.lkg_preserved.fetch_add(1, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use edge_types::codec::{base64_encode, format_rfc3339_utc_secs, parse_rfc3339_utc_secs};
    use edge_types::snapshot::{
        Domain, Endpoint, MAX_ARTIFACT_BYTES, OriginPool, Payload, Policy, Route, SCHEMA_VERSION,
        SNAPSHOT_CONTEXT, Tenant, TrustedKey, canonicalize_json, envelope_signing_bytes,
        payload_content_sha256,
    };
    use ring::rand::SystemRandom;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn build_signed(
        kp: &Ed25519KeyPair,
        generation: u64,
        now: i64,
        expires_offset: i64,
    ) -> Vec<u8> {
        let mut env = Envelope {
            schema_version: SCHEMA_VERSION.into(),
            context: SNAPSHOT_CONTEXT.into(),
            generation,
            deployment_id: "deployment-local".into(),
            created_at: format_rfc3339_utc_secs(now),
            valid_from: format_rfc3339_utc_secs(now),
            expires_at: format_rfc3339_utc_secs(now + expires_offset),
            content_sha256: String::new(),
            signing_key_id: "key-a".into(),
            payload: Payload {
                tenants: vec![Tenant {
                    id: "tenant-a".into(),
                    domains: vec![Domain {
                        id: "dom-a".into(),
                        tenant_id: "tenant-a".into(),
                        hostname: "api.a.example".into(),
                        verified_until: format_rfc3339_utc_secs(now + 86400),
                    }],
                    origin_pools: vec![OriginPool {
                        id: "pool-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation,
                        endpoints: vec![Endpoint {
                            id: "ep-a".into(),
                            tenant_id: "tenant-a".into(),
                            url: "https://origin.a.example".into(),
                            generation,
                        }],
                    }],
                    policies: vec![Policy {
                        id: "pol-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation,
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
                        id: "r-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation,
                        domain_id: "dom-a".into(),
                        origin_pool_id: "pool-a".into(),
                        policy_id: "pol-a".into(),
                        path: "/v1".into(),
                        methods: vec!["GET".into()],
                    }],
                }],
            },
            signature: String::new(),
        };
        env.content_sha256 = payload_content_sha256(&env.payload).unwrap();
        let signing_bytes = envelope_signing_bytes(&env).unwrap();
        env.signature = base64_encode(kp.sign(&signing_bytes).as_ref());
        let raw = serde_json::to_vec(&env).unwrap();
        canonicalize_json(&raw, MAX_ARTIFACT_BYTES).unwrap()
    }

    #[test]
    fn negative_invalid_reload_preserves_lkg_and_tracks_counter() {
        let rng = SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let now = parse_rfc3339_utc_secs("2026-11-11T00:00:00Z").unwrap();
        let pubkey: [u8; 32] = kp.public_key().as_ref().try_into().unwrap();
        let trust = TrustStore::from_keys(vec![TrustedKey {
            id: "key-a".into(),
            public_key: pubkey,
            not_before: now - 3600,
            not_after: now + 86400,
            retired_at: None,
        }])
        .unwrap();

        let store = AtomicSnapshotStore::new();
        let gen1 = build_signed(&kp, 1, now, 3600);
        let gen2 = build_signed(&kp, 2, now, 3600);

        assert_eq!(
            store
                .apply_candidate(&gen2, &trust, "deployment-local", now)
                .unwrap(),
            2
        );
        assert_eq!(store.generation(), 2);
        assert_eq!(store.lkg_preserved_count(), 0);

        // Replay gen1 -> rejected, LKG gen2 preserved
        assert_eq!(
            store.apply_candidate(&gen1, &trust, "deployment-local", now),
            Err(SnapshotReloadError::Verification(SnapshotError::Generation))
        );
        assert_eq!(store.generation(), 2);
        assert_eq!(store.lkg_preserved_count(), 1);

        // Tampered gen3 -> rejected, LKG gen2 preserved
        let gen3 = build_signed(&kp, 3, now, 3600);
        let tampered = String::from_utf8(gen3).unwrap().replace("a-api", "evil");
        assert_eq!(
            store.apply_candidate(tampered.as_bytes(), &trust, "deployment-local", now),
            Err(SnapshotReloadError::Verification(SnapshotError::Digest))
        );
        assert_eq!(store.generation(), 2);
        assert_eq!(store.lkg_preserved_count(), 2);

        // Expired gen3 -> rejected, LKG gen2 preserved
        let expired = build_signed(&kp, 3, now - 7200, 3600);
        assert_eq!(
            store.apply_candidate(&expired, &trust, "deployment-local", now),
            Err(SnapshotReloadError::Verification(SnapshotError::Time))
        );
        assert_eq!(store.generation(), 2);
        assert_eq!(store.lkg_preserved_count(), 3);
    }
}
