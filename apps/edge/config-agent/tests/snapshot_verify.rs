use edge_types::codec::{base64_encode, format_rfc3339_utc_secs};
use edge_types::snapshot::{
    Domain, Endpoint, Envelope, MAX_ARTIFACT_BYTES, OriginPool, Payload, Policy, Route,
    SCHEMA_VERSION, SNAPSHOT_CONTEXT, Tenant, TrustedKeyInput, canonicalize_json,
    envelope_signing_bytes, payload_content_sha256,
};
use ring::rand::SystemRandom;
use ring::signature::{Ed25519KeyPair, KeyPair};
use std::{
    fs,
    process::Command,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn temp_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "aegisgate-config-agent-verify-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

fn make_signed_fixture(now: i64, expires_offset: i64) -> (Vec<u8>, Vec<u8>) {
    let rng = SystemRandom::new();
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
    let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();

    let trust = vec![TrustedKeyInput {
        id: "key-a".into(),
        public_key: base64_encode(kp.public_key().as_ref()),
        not_before: format_rfc3339_utc_secs(now - 3600),
        not_after: format_rfc3339_utc_secs(now + 86400),
        retired_at: None,
    }];
    let trust_bytes = serde_json::to_vec(&trust).unwrap();

    let mut env = Envelope {
        schema_version: SCHEMA_VERSION.into(),
        context: SNAPSHOT_CONTEXT.into(),
        generation: 7,
        deployment_id: "deployment-local".into(),
        created_at: format_rfc3339_utc_secs(now - 60),
        valid_from: format_rfc3339_utc_secs(now - 60),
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
                    generation: 7,
                    endpoints: vec![Endpoint {
                        id: "ep-a".into(),
                        tenant_id: "tenant-a".into(),
                        url: "https://origin.a.example".into(),
                        generation: 7,
                    }],
                }],
                policies: vec![Policy {
                    id: "pol-a".into(),
                    tenant_id: "tenant-a".into(),
                    generation: 7,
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
                    generation: 7,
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
    let msg = envelope_signing_bytes(&env).unwrap();
    env.signature = base64_encode(kp.sign(&msg).as_ref());
    let snap_bytes =
        canonicalize_json(&serde_json::to_vec(&env).unwrap(), MAX_ARTIFACT_BYTES).unwrap();
    (snap_bytes, trust_bytes)
}

#[test]
fn verify_snapshot_cli_accepts_valid_signed_snapshot() {
    let dir = temp_dir();
    let snap_path = dir.join("snapshot.json");
    let trust_path = dir.join("trust.json");
    let (snap, trust) = make_signed_fixture(now_secs(), 3600);
    fs::write(&snap_path, &snap).unwrap();
    fs::write(&trust_path, &trust).unwrap();

    let output = Command::new(env!("CARGO_BIN_EXE_config-agent"))
        .arg("verify-snapshot")
        .arg(&snap_path)
        .arg(&trust_path)
        .arg("deployment-local")
        .output()
        .unwrap();
    fs::remove_dir_all(&dir).unwrap();

    assert!(output.status.success());
    assert_eq!(
        String::from_utf8(output.stdout).unwrap(),
        "snapshot valid; generation=7\n"
    );
}

#[test]
fn negative_verify_snapshot_cli_rejects_tampered_and_expired_snapshots() {
    let dir = temp_dir();
    let snap_path = dir.join("snapshot.json");
    let trust_path = dir.join("trust.json");
    let (snap, trust) = make_signed_fixture(now_secs(), 3600);
    let tampered = String::from_utf8(snap).unwrap().replace("a-api", "evil");
    fs::write(&snap_path, tampered.as_bytes()).unwrap();
    fs::write(&trust_path, &trust).unwrap();

    let output = Command::new(env!("CARGO_BIN_EXE_config-agent"))
        .arg("verify-snapshot")
        .arg(&snap_path)
        .arg(&trust_path)
        .arg("deployment-local")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(65));
    assert!(output.stdout.is_empty());

    // Expired snapshot
    let (exp_snap, exp_trust) = make_signed_fixture(now_secs() - 7200, 3600);
    fs::write(&snap_path, &exp_snap).unwrap();
    fs::write(&trust_path, &exp_trust).unwrap();
    let output_exp = Command::new(env!("CARGO_BIN_EXE_config-agent"))
        .arg("verify-snapshot")
        .arg(&snap_path)
        .arg(&trust_path)
        .arg("deployment-local")
        .output()
        .unwrap();
    fs::remove_dir_all(&dir).unwrap();
    assert_eq!(output_exp.status.code(), Some(65));
}
