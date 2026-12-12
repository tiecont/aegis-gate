//! Authenticated runtime configuration, bounded file loading, and dynamic SNI TLS resolver.

use crate::body::ProxyBody;
use crate::ssrf::SsrfSafeResolver;
use arc_swap::ArcSwap;
use edge_types::snapshot::is_valid_identifier;
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_timeout::TimeoutConnector;
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::{TokioExecutor, TokioTimer},
};
use rustls::{
    ClientConfig, RootCertStore, ServerConfig,
    server::{ClientHello, ResolvesServerCert},
    sign::CertifiedKey,
};
use rustls_pki_types::{CertificateDer, PrivateKeyDer, ServerName, pem::PemObject};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
    fs::{self, File},
    io::Read,
    net::IpAddr,
    os::unix::fs::PermissionsExt,
    path::Path,
    sync::Arc,
    time::Duration,
};

pub const MAX_CONFIG_BYTES: usize = 64 * 1024;
pub const MAX_CERT_BYTES: usize = 128 * 1024;
pub type OriginConnector = TimeoutConnector<HttpsConnector<HttpConnector<SsrfSafeResolver>>>;
pub type OriginClient = Client<OriginConnector, ProxyBody>;

#[derive(Debug)]
pub struct ConfigError(pub String);

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ConfigError {}

impl From<&str> for ConfigError {
    fn from(s: &str) -> Self {
        Self(s.to_owned())
    }
}

impl From<String> for ConfigError {
    fn from(s: String) -> Self {
        Self(s)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TlsDomainCert {
    pub hostname: String,
    pub cert_path: String,
    pub key_path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuntimeConfig {
    pub deployment_id: String,
    pub listen_addr: String,
    pub admin_port: u16,
    pub snapshot_path: String,
    pub trust_path: String,
    pub tls_certs: Vec<TlsDomainCert>,
    pub origin_ca_path: String,
    #[serde(default)]
    pub reload_interval_ms: Option<u64>,
    #[serde(default)]
    pub allow_loopback_lab_origins: bool,
    #[serde(default)]
    pub lab_origin_ports: BTreeMap<String, u16>,
    #[serde(default)]
    pub rate_limit_backend_available: Option<bool>,
}

/// Reads a regular, symlink-free file with bounded size and strict permission checks.
pub fn bounded_read_file(
    path: &Path,
    max_bytes: usize,
    owner_only: bool,
) -> Result<Vec<u8>, ConfigError> {
    let link_meta =
        fs::symlink_metadata(path).map_err(|_| ConfigError("file unreadable".into()))?;
    if link_meta.file_type().is_symlink() {
        return Err(ConfigError("symlink rejected".into()));
    }
    let file = File::open(path).map_err(|_| ConfigError("file open failed".into()))?;
    let meta = file
        .metadata()
        .map_err(|_| ConfigError("metadata failed".into()))?;
    let mode = meta.permissions().mode();
    let bad_perms = if owner_only {
        mode & 0o077 != 0
    } else {
        mode & 0o022 != 0
    };
    if !meta.is_file() || meta.len() > max_bytes as u64 || bad_perms {
        return Err(ConfigError("file bounds or permissions rejected".into()));
    }
    let mut bytes = Vec::new();
    file.take((max_bytes + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| ConfigError("file read failed".into()))?;
    if bytes.len() > max_bytes {
        return Err(ConfigError("file exceeds size bound".into()));
    }
    Ok(bytes)
}

pub fn canonical_host(value: &str) -> Option<String> {
    let authority: http::uri::Authority = value.parse().ok()?;
    if value.contains('@') || (value.contains(':') && authority.port_u16().is_none()) {
        return None;
    }
    let host = authority
        .host()
        .strip_suffix('.')
        .unwrap_or(authority.host())
        .to_ascii_lowercase();
    if host.is_empty()
        || host.len() > 253
        || host.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return None;
    }
    Some(host)
}

impl RuntimeConfig {
    pub fn load_from_path(path: &Path) -> Result<Self, ConfigError> {
        let bytes = bounded_read_file(path, MAX_CONFIG_BYTES, true)?;
        let cfg: Self = serde_json::from_slice(&bytes)
            .map_err(|_| ConfigError("invalid runtime config".into()))?;
        cfg.validate()?;
        Ok(cfg)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        if !is_valid_identifier(&self.deployment_id) {
            return Err("invalid deployment_id".into());
        }
        if !self.allow_loopback_lab_origins && !self.lab_origin_ports.is_empty() {
            return Err("lab_origin_ports forbidden unless allow_loopback_lab_origins=true".into());
        }
        if self.tls_certs.is_empty() || self.tls_certs.len() > 1024 {
            return Err("tls_certs bounds invalid".into());
        }
        let mut seen_hosts = BTreeSet::new();
        for cert in &self.tls_certs {
            let Some(canon) = canonical_host(&cert.hostname) else {
                return Err("invalid tls_certs hostname".into());
            };
            if canon != cert.hostname || !seen_hosts.insert(canon) {
                return Err("duplicate or non-canonical tls_certs hostname".into());
            }
        }
        Ok(())
    }
}

pub fn load_root_cert_store(origin_ca_path: &Path) -> Result<RootCertStore, ConfigError> {
    let ca_bytes = bounded_read_file(origin_ca_path, MAX_CERT_BYTES, false)?;
    let mut roots = RootCertStore::empty();
    for cert in CertificateDer::pem_slice_iter(&ca_bytes) {
        let cert = cert.map_err(|_| ConfigError("invalid origin CA cert".into()))?;
        roots
            .add(cert)
            .map_err(|_| ConfigError("failed to add origin CA cert".into()))?;
    }
    if roots.is_empty() {
        return Err("empty origin CA store".into());
    }
    Ok(roots)
}

pub fn load_sni_cert_map(
    certs_cfg: &[TlsDomainCert],
) -> Result<BTreeMap<String, Arc<CertifiedKey>>, ConfigError> {
    let provider = rustls::crypto::ring::default_provider();
    let mut map = BTreeMap::new();
    for entry in certs_cfg {
        let cert_pem = bounded_read_file(Path::new(&entry.cert_path), MAX_CERT_BYTES, false)?;
        let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(&cert_pem)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| ConfigError("invalid server certificate PEM".into()))?;
        let leaf = certs
            .first()
            .ok_or_else(|| ConfigError("empty certificate chain".into()))?;
        let parsed = rustls::server::ParsedCertificate::try_from(leaf)
            .map_err(|_| ConfigError("unparseable server leaf cert".into()))?;
        let sni = ServerName::try_from(entry.hostname.as_str())
            .map_err(|_| ConfigError("invalid SNI server name".into()))?;
        rustls::client::verify_server_name(&parsed, &sni)
            .map_err(|_| ConfigError("certificate SAN does not match hostname".into()))?;

        let key_pem = bounded_read_file(Path::new(&entry.key_path), MAX_CERT_BYTES, true)?;
        let key = PrivateKeyDer::from_pem_slice(&key_pem)
            .map_err(|_| ConfigError("invalid server private key PEM".into()))?;
        let ck = Arc::new(
            CertifiedKey::from_der(certs, key, &provider)
                .map_err(|_| ConfigError("certificate key mismatch".into()))?,
        );
        ck.keys_match()
            .map_err(|_| ConfigError("certificate public/private key mismatch".into()))?;
        map.insert(entry.hostname.clone(), ck);
    }
    Ok(map)
}

pub struct SniCertResolver(pub Arc<ArcSwap<BTreeMap<String, Arc<CertifiedKey>>>>);

impl fmt::Debug for SniCertResolver {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SniCertResolver(redacted)")
    }
}

impl ResolvesServerCert for SniCertResolver {
    fn resolve(&self, hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        let sni = hello.server_name()?;
        if sni.contains(':') {
            return None;
        }
        let host = canonical_host(sni)?;
        self.0.load().get(&host).cloned()
    }
}

pub fn build_server_tls_config(
    cert_store: Arc<ArcSwap<BTreeMap<String, Arc<CertifiedKey>>>>,
) -> Result<ServerConfig, ConfigError> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut tls = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|_| ConfigError("failed to configure TLS versions".into()))?
        .with_no_client_auth()
        .with_cert_resolver(Arc::new(SniCertResolver(cert_store)));
    tls.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    tls.session_storage = Arc::new(rustls::server::NoServerSessionStorage {});
    tls.send_tls13_tickets = 0;
    Ok(tls)
}

pub fn build_origin_client(
    roots: RootCertStore,
    resolver: SsrfSafeResolver,
) -> Result<OriginClient, ConfigError> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let tls = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|_| ConfigError("failed to configure origin TLS".into()))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let mut http = HttpConnector::new_with_resolver(resolver);
    http.enforce_http(false);
    http.set_connect_timeout(Some(Duration::from_secs(2)));
    let https = HttpsConnectorBuilder::new()
        .with_tls_config(tls)
        .https_only()
        .enable_http1()
        .enable_http2()
        .wrap_connector(http);
    let mut connector = TimeoutConnector::new(https);
    connector.set_connect_timeout(Some(Duration::from_secs(2)));
    connector.set_read_timeout(Some(Duration::from_secs(5)));
    connector.set_write_timeout(Some(Duration::from_secs(5)));

    Ok(Client::builder(TokioExecutor::new())
        .pool_timer(TokioTimer::new())
        .timer(TokioTimer::new())
        .pool_idle_timeout(Duration::from_secs(5))
        .pool_max_idle_per_host(8)
        .http2_max_concurrent_streams(64)
        .http2_max_send_buf_size(65536)
        .http2_max_header_list_size(32768)
        .http1_max_buf_size(32768)
        .http1_max_headers(64)
        .retry_canceled_requests(false)
        .build(connector))
}

pub fn build_lab_host_ip_map(cfg: &RuntimeConfig) -> BTreeMap<String, IpAddr> {
    let mut hosts = BTreeMap::new();
    if cfg.allow_loopback_lab_origins {
        for host in cfg.lab_origin_ports.keys() {
            hosts.insert(host.to_ascii_lowercase(), IpAddr::from([127, 0, 0, 1]));
        }
    }
    hosts
}
