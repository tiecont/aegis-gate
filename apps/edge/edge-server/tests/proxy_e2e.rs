use bytes::Bytes;
use edge_server::{
    body::full,
    config::{RuntimeConfig, TlsDomainCert},
    runtime::EdgeRuntime,
};
use edge_types::codec::{base64_encode, base64url_encode_nopad, format_rfc3339_utc_secs};
use edge_types::snapshot::{
    AuthMode, Domain, Endpoint, Envelope, JwkKey, MAX_ARTIFACT_BYTES, OriginPool, Payload, Policy,
    RateLimitFailMode, Route, SCHEMA_VERSION, SNAPSHOT_CONTEXT, Tenant, TrustedKeyInput,
    canonicalize_json, envelope_signing_bytes, payload_content_sha256,
};
use http::{Request, Response, StatusCode};
use http_body_util::{BodyExt, Empty};
use hyper::{body::Incoming, service::service_fn};
use hyper_util::rt::TokioIo;
use ring::rand::SystemRandom;
use ring::signature::{Ed25519KeyPair, KeyPair};
use rustls::{
    ClientConfig, RootCertStore, ServerConfig,
    pki_types::{CertificateDer, PrivateKeyDer, ServerName, pem::PemObject},
};
use std::{
    collections::BTreeMap,
    convert::Infallible,
    fs,
    net::SocketAddr,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio_rustls::{TlsAcceptor, TlsConnector};

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "aegisgate-edge-e2e-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

// --- Minimal pure-Rust ASN.1 DER X.509 v3 Ed25519 generator for isolated TLS tests ---

fn der_len(len: usize) -> Vec<u8> {
    if len < 0x80 {
        vec![len as u8]
    } else if len <= 0xff {
        vec![0x81, len as u8]
    } else {
        vec![0x82, (len >> 8) as u8, (len & 0xff) as u8]
    }
}

fn der_tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + 4 + content.len());
    out.push(tag);
    out.extend_from_slice(&der_len(content.len()));
    out.extend_from_slice(content);
    out
}

fn der_seq(items: &[Vec<u8>]) -> Vec<u8> {
    let body: Vec<u8> = items.iter().flat_map(|v| v.iter().copied()).collect();
    der_tlv(0x30, &body)
}

fn der_set(items: &[Vec<u8>]) -> Vec<u8> {
    let body: Vec<u8> = items.iter().flat_map(|v| v.iter().copied()).collect();
    der_tlv(0x31, &body)
}

fn der_oid(oid: &[u8]) -> Vec<u8> {
    der_tlv(0x06, oid)
}

fn der_int(bytes: &[u8]) -> Vec<u8> {
    der_tlv(0x02, bytes)
}

fn der_bit_string(bytes: &[u8]) -> Vec<u8> {
    let mut content = Vec::with_capacity(1 + bytes.len());
    content.push(0); // 0 unused bits
    content.extend_from_slice(bytes);
    der_tlv(0x03, &content)
}

fn der_name(cn: &str) -> Vec<u8> {
    // OID 2.5.4.3 (commonName) = 55 04 03
    let atv = der_seq(&[der_oid(&[0x55, 0x04, 0x03]), der_tlv(0x0c, cn.as_bytes())]);
    der_seq(&[der_set(&[atv])])
}

fn pem_encode(label: &str, der: &[u8]) -> String {
    let b64 = base64_encode(der);
    let mut out = format!("-----BEGIN {label}-----\n");
    for chunk in b64.as_bytes().chunks(64) {
        out.push_str(std::str::from_utf8(chunk).unwrap());
        out.push('\n');
    }
    out.push_str(&format!("-----END {label}-----\n"));
    out
}

fn ed25519_alg_id() -> Vec<u8> {
    // OID 1.3.101.112 = 2b 65 70
    der_seq(&[der_oid(&[0x2b, 0x65, 0x70])])
}

fn build_ed25519_cert(
    subject_cn: &str,
    issuer_cn: &str,
    serial: u8,
    subject_pub: &[u8],
    issuer_kp: &Ed25519KeyPair,
    is_ca: bool,
    san_dns: Option<&str>,
) -> Vec<u8> {
    let version = der_tlv(0xa0, &der_int(&[0x02]));
    let serial_num = der_int(&[serial]);
    let sig_alg = ed25519_alg_id();
    let issuer = der_name(issuer_cn);
    let validity = der_seq(&[
        der_tlv(0x17, b"200101000000Z"),
        der_tlv(0x17, b"350101000000Z"),
    ]);
    let subject = der_name(subject_cn);
    let spki = der_seq(&[ed25519_alg_id(), der_bit_string(subject_pub)]);

    let mut exts = Vec::new();
    if is_ca {
        // BasicConstraints (2.5.29.19 = 55 1d 13), critical=true, CA:TRUE
        let bc_val = der_seq(&[der_tlv(0x01, &[0xff])]);
        exts.push(der_seq(&[
            der_oid(&[0x55, 0x1d, 0x13]),
            der_tlv(0x01, &[0xff]),
            der_tlv(0x04, &bc_val),
        ]));
        // KeyUsage (2.5.29.15 = 55 1d 0f): keyCertSign (bit 5 -> 0x04, unused 2)
        let ku_val = der_tlv(0x03, &[0x02, 0x04]);
        exts.push(der_seq(&[
            der_oid(&[0x55, 0x1d, 0x0f]),
            der_tlv(0x01, &[0xff]),
            der_tlv(0x04, &ku_val),
        ]));
    } else {
        // BasicConstraints CA:FALSE
        let bc_val = der_seq(&[]);
        exts.push(der_seq(&[
            der_oid(&[0x55, 0x1d, 0x13]),
            der_tlv(0x01, &[0xff]),
            der_tlv(0x04, &bc_val),
        ]));
        if let Some(dns) = san_dns {
            // SubjectAltName (2.5.29.17 = 55 1d 11): dNSName [2] IMPLICIT
            let san_val = der_seq(&[der_tlv(0x82, dns.as_bytes())]);
            exts.push(der_seq(&[
                der_oid(&[0x55, 0x1d, 0x11]),
                der_tlv(0x04, &san_val),
            ]));
        }
        // ExtendedKeyUsage (2.5.29.37 = 55 1d 25): serverAuth (1.3.6.1.5.5.7.3.1 = 2b 06 01 05 05 07 03 01)
        let eku_val = der_seq(&[der_oid(&[0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01])]);
        exts.push(der_seq(&[
            der_oid(&[0x55, 0x1d, 0x25]),
            der_tlv(0x04, &eku_val),
        ]));
    }
    let extensions = der_tlv(0xa3, &der_seq(&exts));

    let tbs = der_seq(&[
        version,
        serial_num,
        sig_alg.clone(),
        issuer,
        validity,
        subject,
        spki,
        extensions,
    ]);
    let sig = issuer_kp.sign(&tbs);
    der_seq(&[tbs, sig_alg, der_bit_string(sig.as_ref())])
}

struct GeneratedPki {
    ca_pem: String,
    edge_cert_pem: String,
    edge_key_pem: String,
    origin_cert_pem: String,
    origin_key_pem: String,
}

fn generate_test_pki() -> GeneratedPki {
    let rng = SystemRandom::new();
    let ca_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
    let ca_kp = Ed25519KeyPair::from_pkcs8(ca_pkcs8.as_ref()).unwrap();
    let ca_der = build_ed25519_cert(
        "AegisGate Test CA",
        "AegisGate Test CA",
        1,
        ca_kp.public_key().as_ref(),
        &ca_kp,
        true,
        None,
    );

    let edge_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
    let edge_kp = Ed25519KeyPair::from_pkcs8(edge_pkcs8.as_ref()).unwrap();
    let edge_der = build_ed25519_cert(
        "api.a.example",
        "AegisGate Test CA",
        2,
        edge_kp.public_key().as_ref(),
        &ca_kp,
        false,
        Some("api.a.example"),
    );

    let origin_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
    let origin_kp = Ed25519KeyPair::from_pkcs8(origin_pkcs8.as_ref()).unwrap();
    let origin_der = build_ed25519_cert(
        "origin.a.example",
        "AegisGate Test CA",
        3,
        origin_kp.public_key().as_ref(),
        &ca_kp,
        false,
        Some("origin.a.example"),
    );

    GeneratedPki {
        ca_pem: pem_encode("CERTIFICATE", &ca_der),
        edge_cert_pem: pem_encode("CERTIFICATE", &edge_der),
        edge_key_pem: pem_encode("PRIVATE KEY", edge_pkcs8.as_ref()),
        origin_cert_pem: pem_encode("CERTIFICATE", &origin_der),
        origin_key_pem: pem_encode("PRIVATE KEY", origin_pkcs8.as_ref()),
    }
}

fn write_file_mode(path: &Path, data: &[u8], mode: u32) {
    fs::write(path, data).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

fn sign_snapshot(
    kp: &Ed25519KeyPair,
    jwt_kp: &Ed25519KeyPair,
    generation: u64,
    now: i64,
    rpm: u32,
    burst: u32,
) -> Vec<u8> {
    let jwk = JwkKey {
        kid: "jwt-k1".into(),
        kty: "OKP".into(),
        alg: "EdDSA".into(),
        crv: Some("Ed25519".into()),
        x: Some(base64url_encode_nopad(jwt_kp.public_key().as_ref())),
        y: None,
        n: None,
        e: None,
        key_use: Some("sig".into()),
    };
    let mut env = Envelope {
        schema_version: SCHEMA_VERSION.into(),
        context: SNAPSHOT_CONTEXT.into(),
        generation,
        deployment_id: "deployment-local".into(),
        created_at: format_rfc3339_utc_secs(now - 60),
        valid_from: format_rfc3339_utc_secs(now - 60),
        expires_at: format_rfc3339_utc_secs(now + 3600),
        content_sha256: String::new(),
        signing_key_id: "snap-k1".into(),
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
                    auth_mode: Some(AuthMode::Jwt),
                    api_key_hashes: None,
                    rate_limit_rpm: Some(rpm),
                    rate_limit_burst: Some(burst),
                    rate_limit_fail_mode: Some(RateLimitFailMode::LocalFallback),
                    jwks_keys: Some(vec![jwk]),
                }],
                routes: vec![Route {
                    id: "route-a".into(),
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
    let msg = envelope_signing_bytes(&env).unwrap();
    env.signature = base64_encode(kp.sign(&msg).as_ref());
    canonicalize_json(&serde_json::to_vec(&env).unwrap(), MAX_ARTIFACT_BYTES).unwrap()
}

fn sign_jwt(kp: &Ed25519KeyPair, aud: &str, exp: i64, sub: &str) -> String {
    let h = base64url_encode_nopad(br#"{"alg":"EdDSA","kid":"jwt-k1","typ":"JWT"}"#);
    let claims =
        format!(r#"{{"iss":"https://id.a.example","aud":"{aud}","sub":"{sub}","exp":{exp}}}"#);
    let p = base64url_encode_nopad(claims.as_bytes());
    let msg = format!("{h}.{p}");
    let s = base64url_encode_nopad(kp.sign(msg.as_bytes()).as_ref());
    format!("{msg}.{s}")
}

#[derive(Clone, Default)]
struct RecordedOriginHeaders {
    x_aegis_tenant_id: Option<String>,
    x_aegis_request_id: Option<String>,
    x_tenant_id: Option<String>,
    x_forwarded_for: Option<String>,
}

async fn start_tls_origin(
    cert_pem: &str,
    key_pem: &str,
) -> (
    u16,
    Arc<Mutex<Vec<RecordedOriginHeaders>>>,
    oneshot::Sender<()>,
) {
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(cert_pem.as_bytes())
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let key = PrivateKeyDer::from_pem_slice(key_pem.as_bytes()).unwrap();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let server_cfg = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    let acceptor = TlsAcceptor::from(Arc::new(server_cfg));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let recorded = Arc::new(Mutex::new(Vec::new()));
    let rec_clone = recorded.clone();
    let (tx, mut rx) = oneshot::channel::<()>();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut rx => break,
                Ok((tcp, _)) = listener.accept() => {
                    let acc = acceptor.clone();
                    let rec = rec_clone.clone();
                    tokio::spawn(async move {
                        let Ok(tls) = acc.accept(tcp).await else { return; };
                        let svc = service_fn(move |req: Request<Incoming>| {
                            let rec = rec.clone();
                            async move {
                                let hdrs = RecordedOriginHeaders {
                                    x_aegis_tenant_id: req.headers().get("x-aegis-tenant-id").and_then(|v| v.to_str().ok()).map(str::to_owned),
                                    x_aegis_request_id: req.headers().get("x-aegis-request-id").and_then(|v| v.to_str().ok()).map(str::to_owned),
                                    x_tenant_id: req.headers().get("x-tenant-id").and_then(|v| v.to_str().ok()).map(str::to_owned),
                                    x_forwarded_for: req.headers().get("x-forwarded-for").and_then(|v| v.to_str().ok()).map(str::to_owned),
                                };
                                rec.lock().unwrap().push(hdrs);
                                Ok::<_, Infallible>(Response::new(full(Bytes::from_static(b"{\"origin\":\"ok\"}"))))
                            }
                        });
                        let _ = hyper::server::conn::http1::Builder::new()
                            .serve_connection(TokioIo::new(tls), svc)
                            .await;
                    });
                }
            }
        }
    });

    (port, recorded, tx)
}

async fn https_get(
    addr: SocketAddr,
    ca_pem: &str,
    sni: &str,
    host_header: &str,
    path: &str,
    extra_headers: &[(&str, &str)],
) -> (StatusCode, BTreeMap<String, String>, Vec<u8>) {
    let mut roots = RootCertStore::empty();
    for c in CertificateDer::pem_slice_iter(ca_pem.as_bytes()) {
        roots.add(c.unwrap()).unwrap();
    }
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let client_cfg = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let connector = TlsConnector::from(Arc::new(client_cfg));
    let tcp = TcpStream::connect(addr).await.unwrap();
    let tls = connector
        .connect(ServerName::try_from(sni.to_owned()).unwrap(), tcp)
        .await
        .unwrap();

    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tls))
        .await
        .unwrap();
    tokio::spawn(async move {
        let _ = conn.await;
    });

    let mut builder = Request::builder()
        .method("GET")
        .uri(path)
        .header("host", host_header);
    for &(k, v) in extra_headers {
        builder = builder.header(k, v);
    }
    let req = builder.body(Empty::<Bytes>::new()).unwrap();
    let res = sender.send_request(req).await.unwrap();
    let status = res.status();
    let mut headers = BTreeMap::new();
    for (k, v) in res.headers() {
        if let Ok(s) = v.to_str() {
            headers.insert(k.as_str().to_ascii_lowercase(), s.to_owned());
        }
    }
    let body = res.into_body().collect().await.unwrap().to_bytes().to_vec();
    (status, headers, body)
}

async fn plain_admin_get(addr: SocketAddr, path: &str) -> (StatusCode, String) {
    let tcp = TcpStream::connect(addr).await.unwrap();
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tcp))
        .await
        .unwrap();
    tokio::spawn(async move {
        let _ = conn.await;
    });
    let req = Request::builder()
        .method("GET")
        .uri(path)
        .header("host", "127.0.0.1")
        .body(Empty::<Bytes>::new())
        .unwrap();
    let res = sender.send_request(req).await.unwrap();
    let status = res.status();
    let body =
        String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    (status, body)
}

#[tokio::test]
async fn tls_loopback_proxy_e2e_auth_ratelimit_hot_reload_and_admin() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let dir = temp_dir();
    let pki = generate_test_pki();
    let (origin_port, recorded_headers, origin_stop) =
        start_tls_origin(&pki.origin_cert_pem, &pki.origin_key_pem).await;

    let ca_path = dir.join("ca.pem");
    let edge_cert_path = dir.join("edge.pem");
    let edge_key_path = dir.join("edge.key");
    let trust_path = dir.join("trust.json");
    let snap_path = dir.join("snapshot.json");

    write_file_mode(&ca_path, pki.ca_pem.as_bytes(), 0o644);
    write_file_mode(&edge_cert_path, pki.edge_cert_pem.as_bytes(), 0o644);
    write_file_mode(&edge_key_path, pki.edge_key_pem.as_bytes(), 0o600);

    let rng = SystemRandom::new();
    let snap_kp =
        Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&rng).unwrap().as_ref()).unwrap();
    let jwt_kp =
        Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&rng).unwrap().as_ref()).unwrap();

    let now = now_secs();
    let trust = vec![TrustedKeyInput {
        id: "snap-k1".into(),
        public_key: base64_encode(snap_kp.public_key().as_ref()),
        not_before: format_rfc3339_utc_secs(now - 3600),
        not_after: format_rfc3339_utc_secs(now + 86400),
        retired_at: None,
    }];
    write_file_mode(&trust_path, &serde_json::to_vec(&trust).unwrap(), 0o644);

    // Generation 2 with burst=2, rpm=60
    let gen2_bytes = sign_snapshot(&snap_kp, &jwt_kp, 2, now, 60, 2);
    write_file_mode(&snap_path, &gen2_bytes, 0o644);

    let mut lab_ports = BTreeMap::new();
    lab_ports.insert("origin.a.example".into(), origin_port);

    let cfg = RuntimeConfig {
        deployment_id: "deployment-local".into(),
        listen_addr: "127.0.0.1:0".into(),
        admin_port: 0,
        snapshot_path: snap_path.to_str().unwrap().into(),
        trust_path: trust_path.to_str().unwrap().into(),
        tls_certs: vec![TlsDomainCert {
            hostname: "api.a.example".into(),
            cert_path: edge_cert_path.to_str().unwrap().into(),
            key_path: edge_key_path.to_str().unwrap().into(),
        }],
        origin_ca_path: ca_path.to_str().unwrap().into(),
        reload_interval_ms: Some(30),
        allow_loopback_lab_origins: true,
        lab_origin_ports: lab_ports,
        rate_limit_backend_available: Some(true),
    };

    let runtime = EdgeRuntime::start(cfg).await.unwrap();
    let edge_addr = runtime.listen_addr;
    let admin_addr = runtime.admin_addr;

    // 1. /healthz and /readyz
    let (hz_status, _) = plain_admin_get(admin_addr, "/healthz").await;
    assert_eq!(hz_status, StatusCode::OK);
    let (rz_status, rz_body) = plain_admin_get(admin_addr, "/readyz").await;
    assert_eq!(rz_status, StatusCode::OK);
    assert!(rz_body.contains("\"ready\":true"));
    assert!(rz_body.contains("\"generation\":2"));

    // 2. SNI/Host binding mismatch -> 421
    let (st_421, _, _) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "other.example",
        "/v1/hello",
        &[],
    )
    .await;
    assert_eq!(st_421, StatusCode::MISDIRECTED_REQUEST);

    // 3. Unmatched route -> 404
    let (st_404, _, _) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "api.a.example",
        "/unknown",
        &[],
    )
    .await;
    assert_eq!(st_404, StatusCode::NOT_FOUND);

    // 4. AuthN/AuthZ denials: missing -> 401, wrong audience -> 403
    let (st_401, _, _) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "api.a.example",
        "/v1/hello",
        &[],
    )
    .await;
    assert_eq!(st_401, StatusCode::UNAUTHORIZED);

    let wrong_aud_jwt = format!("Bearer {}", sign_jwt(&jwt_kp, "wrong-aud", now + 600, "u1"));
    let (st_403, _, _) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "api.a.example",
        "/v1/hello",
        &[("authorization", &wrong_aud_jwt)],
    )
    .await;
    assert_eq!(st_403, StatusCode::FORBIDDEN);

    // 5. Happy path + header sanitization + rate limit (burst=2 -> 3rd gets 429)
    let valid_jwt = format!(
        "Bearer {}",
        sign_jwt(&jwt_kp, "a-api", now + 600, "u-alice")
    );
    let (st_200, _, body_200) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "api.a.example",
        "/v1/hello",
        &[
            ("authorization", &valid_jwt),
            ("x-tenant-id", "spoofed-tenant"),
            ("x-forwarded-for", "192.0.2.99"),
        ],
    )
    .await;
    assert_eq!(st_200, StatusCode::OK);
    assert_eq!(body_200, b"{\"origin\":\"ok\"}");

    {
        let recs = recorded_headers.lock().unwrap();
        assert_eq!(recs.len(), 1);
        assert_eq!(recs[0].x_aegis_tenant_id.as_deref(), Some("tenant-a"));
        assert!(recs[0].x_aegis_request_id.is_some());
        assert_eq!(recs[0].x_tenant_id, None);
        assert_eq!(recs[0].x_forwarded_for, None);
    }

    // 2nd allowed request (consumes burst=2)
    let (st_200_2, _, _) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "api.a.example",
        "/v1/hello",
        &[("authorization", &valid_jwt)],
    )
    .await;
    assert_eq!(st_200_2, StatusCode::OK);

    // 3rd request -> 429 + Retry-After
    let (st_429, hdrs_429, _) = https_get(
        edge_addr,
        &pki.ca_pem,
        "api.a.example",
        "api.a.example",
        "/v1/hello",
        &[("authorization", &valid_jwt)],
    )
    .await;
    assert_eq!(st_429, StatusCode::TOO_MANY_REQUESTS);
    assert!(hdrs_429.contains_key("retry-after"));

    // 6. Invalid hot-reload (tampered gen3) retains LKG gen2
    let gen3_bytes = sign_snapshot(&snap_kp, &jwt_kp, 3, now, 60, 2);
    let tampered_gen3 = String::from_utf8(gen3_bytes.clone())
        .unwrap()
        .replace("a-api", "tampered");
    write_file_mode(&snap_path, tampered_gen3.as_bytes(), 0o644);
    tokio::time::sleep(Duration::from_millis(120)).await;

    let (_, rz_after_bad) = plain_admin_get(admin_addr, "/readyz").await;
    assert!(rz_after_bad.contains("\"generation\":2"));

    // 7. Valid hot-reload to gen3 swaps atomically
    write_file_mode(&snap_path, &gen3_bytes, 0o644);
    tokio::time::sleep(Duration::from_millis(120)).await;
    let (_, rz_after_good) = plain_admin_get(admin_addr, "/readyz").await;
    assert!(rz_after_good.contains("\"generation\":3"));

    // 8. Prometheus /metrics check
    let (m_status, metrics_text) = plain_admin_get(admin_addr, "/metrics").await;
    assert_eq!(m_status, StatusCode::OK);
    for required in [
        "aegis_edge_requests_total",
        "aegis_edge_auth_denied_total 2",
        "aegis_edge_rate_limited_total 1",
        "aegis_edge_ssrf_blocked_total",
        "aegis_edge_circuit_open_total",
        "aegis_edge_config_generation 3",
        "aegis_edge_lkg_preserved_total 1",
    ] {
        assert!(
            metrics_text.contains(required),
            "missing metric `{required}` in:\n{metrics_text}"
        );
    }

    runtime.shutdown().await;
    let _ = origin_stop.send(());
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn negative_runtime_config_rejects_insecure_permissions_and_untrusted_lab_ports() {
    let dir = temp_dir();
    let cfg_path = dir.join("runtime.json");
    let mut lab_ports = BTreeMap::new();
    lab_ports.insert("origin.a.example".into(), 8443);

    let cfg = RuntimeConfig {
        deployment_id: "deployment-local".into(),
        listen_addr: "127.0.0.1:0".into(),
        admin_port: 0,
        snapshot_path: "/nonexistent/snap.json".into(),
        trust_path: "/nonexistent/trust.json".into(),
        tls_certs: vec![TlsDomainCert {
            hostname: "api.a.example".into(),
            cert_path: "/nonexistent/cert.pem".into(),
            key_path: "/nonexistent/key.pem".into(),
        }],
        origin_ca_path: "/nonexistent/ca.pem".into(),
        reload_interval_ms: None,
        allow_loopback_lab_origins: false,
        lab_origin_ports: lab_ports,
        rate_limit_backend_available: None,
    };

    // World-readable config rejected (must exit 78)
    write_file_mode(&cfg_path, &serde_json::to_vec(&cfg).unwrap(), 0o644);
    let out1 = Command::new(env!("CARGO_BIN_EXE_edge-server"))
        .args(["--config", cfg_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(out1.status.code(), Some(78));

    // Owner-only 0600 but lab_origin_ports without allow_loopback_lab_origins -> exit 78
    fs::set_permissions(&cfg_path, fs::Permissions::from_mode(0o600)).unwrap();
    let out2 = Command::new(env!("CARGO_BIN_EXE_edge-server"))
        .args(["--config", cfg_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(out2.status.code(), Some(78));

    fs::remove_dir_all(&dir).unwrap();
}
