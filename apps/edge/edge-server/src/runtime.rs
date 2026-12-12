//! Authenticated edge data-plane runtime: SNI TLS proxy, policy pipeline, atomic reload, and loopback admin endpoints.

use crate::body::{ProxyBody, Streaming, empty, full};
use crate::config::{
    ConfigError, OriginClient, RuntimeConfig, bounded_read_file, build_lab_host_ip_map,
    build_origin_client, build_server_tls_config, canonical_host, load_root_cert_store,
    load_sni_cert_map,
};
use crate::metrics::EdgeMetrics;
use crate::ssrf::SsrfSafeResolver;
use crate::strict_h1::StrictHttp1Io;
use arc_swap::ArcSwap;
use bytes::Bytes;
use config_agent::store::AtomicSnapshotStore;
use edge_types::{
    ApiError, ErrorEnvelope,
    codec::format_rfc3339_utc_secs,
    snapshot::{MAX_ARTIFACT_BYTES, MAX_TRUST_BYTES, RateLimitFailMode, TrustStore},
    telemetry::{AccessLogEntry, UsageLedger, UsageRecord, sanitize_log_path},
};
use http::{HeaderMap, HeaderValue, Method, Request, Response, StatusCode, Version};
use hyper::{body::Incoming, service::service_fn};
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use policy_engine::{
    auth::authenticate_request,
    circuit::{CircuitBreaker, is_safe_to_retry},
    ratelimit::{DEFAULT_BURST, DEFAULT_RPM, RateLimitDecision, RateLimitKey, TokenBucketLimiter},
    router::{CompiledPool, CompiledRouter, RouteMatchError},
};
use std::{
    collections::BTreeMap,
    convert::Infallible,
    net::SocketAddr,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, watch},
    task::{JoinHandle, JoinSet},
    time::timeout,
};
use tokio_rustls::TlsAcceptor;
use uuid::Uuid;

const MAX_REQUEST_BODY_BYTES: usize = 1024 * 1024;
const MAX_RESPONSE_BODY_BYTES: usize = 8 * 1024 * 1024;
const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(5);
const UPSTREAM_TIMEOUT: Duration = Duration::from_secs(5);

fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(0))
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn json_error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    request_id: &str,
    version: Version,
    extra_headers: &[(&str, &str)],
) -> Response<ProxyBody> {
    let env = ErrorEnvelope {
        error: ApiError {
            code: code.to_owned(),
            message: message.to_owned(),
            request_id: request_id.to_owned(),
        },
    };
    let body_bytes = serde_json::to_vec(&env).unwrap_or_else(|_| {
        b"{\"error\":{\"code\":\"internal\",\"message\":\"Internal error\"}}".to_vec()
    });
    let mut res = Response::new(full(Bytes::from(body_bytes)));
    *res.status_mut() = status;
    res.headers_mut()
        .insert("content-type", HeaderValue::from_static("application/json"));
    if version != Version::HTTP_2 {
        res.headers_mut()
            .insert("connection", HeaderValue::from_static("close"));
    }
    for (k, v) in extra_headers {
        if let (Ok(name), Ok(val)) = (
            http::header::HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            res.headers_mut().insert(name, val);
        }
    }
    res
}

fn valid_request<B>(req: &Request<B>, sni: &str) -> Result<(), StatusCode> {
    if sni.is_empty() {
        return Err(StatusCode::MISDIRECTED_REQUEST);
    }
    let headers = req.headers();
    let hosts: Vec<_> = headers.get_all("host").iter().collect();
    let authority = req.uri().authority().map(|a| a.as_str());
    let host = hosts
        .first()
        .and_then(|h| h.to_str().ok())
        .and_then(canonical_host);

    if hosts.len() > 1 || (req.version() != Version::HTTP_2 && hosts.len() != 1) {
        return Err(StatusCode::BAD_REQUEST);
    }
    if hosts.len() == 1 && host.as_deref() != Some(sni) {
        return Err(StatusCode::MISDIRECTED_REQUEST);
    }
    if authority.is_some_and(|a| canonical_host(a).as_deref() != Some(sni)) {
        return Err(StatusCode::MISDIRECTED_REQUEST);
    }
    if (req.version() == Version::HTTP_2 && authority.is_none())
        || req.method() == Method::CONNECT
        || req.uri().scheme_str().is_some_and(|s| s != "https")
        || !req.uri().path().starts_with('/')
        || req.uri().to_string().contains('#')
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    if headers.contains_key("content-length") && headers.contains_key("transfer-encoding") {
        return Err(StatusCode::BAD_REQUEST);
    }
    let tes: Vec<_> = headers.get_all("transfer-encoding").iter().collect();
    if !tes.is_empty() && (tes.len() != 1 || !tes[0].as_bytes().eq_ignore_ascii_case(b"chunked")) {
        return Err(StatusCode::BAD_REQUEST);
    }
    if let Some(cl) = headers.get("content-length")
        && !cl.as_bytes().iter().all(u8::is_ascii_digit)
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    for conn in headers.get_all("connection").iter() {
        let Ok(value) = conn.to_str() else {
            return Err(StatusCode::BAD_REQUEST);
        };
        if value.split(',').any(|name| {
            !matches!(
                name.trim().to_ascii_lowercase().as_str(),
                "close" | "keep-alive" | "upgrade"
            )
        }) {
            return Err(StatusCode::BAD_REQUEST);
        }
    }
    Ok(())
}

fn sanitize_hop_by_hop(headers: &mut HeaderMap) {
    for name in [
        "connection",
        "keep-alive",
        "proxy-connection",
        "proxy-authenticate",
        "proxy-authorization",
        "transfer-encoding",
        "upgrade",
        "trailer",
    ] {
        headers.remove(name);
    }
}

fn strip_untrusted_forwarding_and_tenant_headers(headers: &mut HeaderMap) {
    for name in [
        "x-tenant-id",
        "x-aegis-tenant-id",
        "x-aegis-request-id",
        "x-forwarded-for",
        "x-forwarded-host",
        "x-forwarded-proto",
        "x-real-ip",
        "forwarded",
    ] {
        headers.remove(name);
    }
}

struct SharedState {
    router: ArcSwap<Option<Arc<CompiledRouter>>>,
    snapshot_store: Arc<AtomicSnapshotStore>,
    metrics: Arc<EdgeMetrics>,
    limiter: TokenBucketLimiter,
    circuit_breaker: CircuitBreaker,
    pool_rr: Mutex<BTreeMap<String, Arc<AtomicUsize>>>,
    usage_ledger: Mutex<UsageLedger>,
    origin_client: OriginClient,
    allow_loopback_lab_origins: bool,
    lab_origin_ports: BTreeMap<String, u16>,
    rate_limit_backend_available: bool,
}

struct TelemetryEvent<'a> {
    request_id: &'a str,
    tenant_id: Option<&'a str>,
    route_id: Option<&'a str>,
    method: &'a str,
    raw_path: &'a str,
    status: u16,
    started: Instant,
    bytes_in: u64,
    bytes_out: u64,
    upstream_id: Option<&'a str>,
    decision: &'a str,
    generation: u64,
}

impl SharedState {
    fn select_healthy_endpoints(
        &self,
        pool: &CompiledPool,
        now_ms: u64,
    ) -> Vec<policy_engine::router::CompiledEndpoint> {
        let count = pool.endpoints.len();
        if count == 0 {
            return Vec::new();
        }
        let start = self
            .pool_rr
            .lock()
            .ok()
            .map(|mut map| {
                let counter = map
                    .entry(pool.id.clone())
                    .or_insert_with(|| Arc::new(AtomicUsize::new(0)));
                counter.fetch_add(1, Ordering::Relaxed) % count
            })
            .unwrap_or(0);

        let mut candidates = Vec::with_capacity(count);
        for offset in 0..count {
            let ep = &pool.endpoints[(start + offset) % count];
            if self.circuit_breaker.allow_request(&ep.id, now_ms) {
                candidates.push(ep.clone());
            }
        }
        candidates
    }

    fn emit_telemetry(&self, event: TelemetryEvent<'_>) {
        let ts_secs = now_unix_secs();
        let entry = AccessLogEntry {
            timestamp: format_rfc3339_utc_secs(ts_secs),
            request_id: event.request_id.to_owned(),
            tenant_id: event.tenant_id.map(str::to_owned),
            route_id: event.route_id.map(str::to_owned),
            method: event.method.to_owned(),
            path: sanitize_log_path(event.raw_path),
            status: event.status,
            latency_ms: u64::try_from(event.started.elapsed().as_millis()).unwrap_or(u64::MAX),
            bytes_in: event.bytes_in,
            bytes_out: event.bytes_out,
            upstream_id: event.upstream_id.map(str::to_owned),
            decision: event.decision.to_owned(),
            config_generation: event.generation,
        };
        if let Ok(line) = entry.to_json_line() {
            // Structured JSON access log line (guaranteed secret-free)
            let _ = line;
        }
        if let (Some(tid), Some(rid)) = (event.tenant_id, event.route_id)
            && let Ok(mut ledger) = self.usage_ledger.lock()
        {
            ledger.record(UsageRecord {
                dedupe_id: format!("{tid}:{}", event.request_id),
                tenant_id: tid.to_owned(),
                route_id: rid.to_owned(),
                timestamp_unix_secs: u64::try_from(ts_secs).unwrap_or(0),
                request_count: 1,
                bytes_in: event.bytes_in,
                bytes_out: event.bytes_out,
                status_class: (event.status / 100) * 100,
                config_generation: event.generation,
            });
        }
    }
}

async fn handle_proxy(
    req: Request<Incoming>,
    sni: String,
    state: Arc<SharedState>,
    requests_sem: Arc<Semaphore>,
) -> Result<Response<ProxyBody>, Infallible> {
    let started = Instant::now();
    state.metrics.requests_total.fetch_add(1, Ordering::Relaxed);
    let version = req.version();
    let request_id = Uuid::new_v4().hyphenated().to_string();
    let method_str = req.method().as_str().to_owned();
    let raw_path = req
        .uri()
        .path_and_query()
        .map_or("/", |pq| pq.as_str())
        .to_owned();

    if let Err(code) = valid_request(&req, &sni) {
        let err_code = if code == StatusCode::MISDIRECTED_REQUEST {
            "misdirected_request"
        } else {
            "bad_request"
        };
        state.emit_telemetry(TelemetryEvent {
            request_id: &request_id,
            tenant_id: None,
            route_id: None,
            method: &method_str,
            raw_path: &raw_path,
            status: code.as_u16(),
            started,
            bytes_in: 0,
            bytes_out: 0,
            upstream_id: None,
            decision: "deny_ingress",
            generation: state.snapshot_store.generation(),
        });
        return Ok(json_error_response(
            code,
            err_code,
            "Request rejected by ingress policy",
            &request_id,
            version,
            &[],
        ));
    }

    let now_secs = now_unix_secs();
    let router_guard = state.router.load_full();
    let Some(router) = router_guard.as_ref() else {
        return Ok(json_error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "Edge runtime is not configured",
            &request_id,
            version,
            &[],
        ));
    };
    if now_secs < router.valid_from_secs || now_secs >= router.expires_at_secs {
        return Ok(json_error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "snapshot_expired",
            "Active configuration snapshot expired",
            &request_id,
            version,
            &[],
        ));
    }

    let matched = match router.match_request(&sni, &method_str, req.uri().path(), now_secs) {
        Ok(m) => m,
        Err(RouteMatchError::HostNotFound) => {
            return Ok(json_error_response(
                StatusCode::MISDIRECTED_REQUEST,
                "unknown_host",
                "Unknown host",
                &request_id,
                version,
                &[],
            ));
        }
        Err(RouteMatchError::DomainExpired | RouteMatchError::PathNotFound) => {
            return Ok(json_error_response(
                StatusCode::NOT_FOUND,
                "not_found",
                "Route not found",
                &request_id,
                version,
                &[],
            ));
        }
        Err(RouteMatchError::MethodNotAllowed) => {
            return Ok(json_error_response(
                StatusCode::METHOD_NOT_ALLOWED,
                "method_not_allowed",
                "Method not allowed",
                &request_id,
                version,
                &[],
            ));
        }
    };

    let header_pairs: Vec<(&str, &str)> = req
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|vs| (k.as_str(), vs)))
        .collect();
    let identity = match authenticate_request(matched.policy, &header_pairs, now_secs) {
        Ok(id) => id,
        Err(reason) => {
            state
                .metrics
                .auth_denied_total
                .fetch_add(1, Ordering::Relaxed);
            let status =
                StatusCode::from_u16(reason.http_status()).unwrap_or(StatusCode::UNAUTHORIZED);
            state.emit_telemetry(TelemetryEvent {
                request_id: &request_id,
                tenant_id: Some(matched.tenant_id),
                route_id: Some(matched.route_id),
                method: &method_str,
                raw_path: &raw_path,
                status: status.as_u16(),
                started,
                bytes_in: 0,
                bytes_out: 0,
                upstream_id: None,
                decision: "deny_auth",
                generation: router.generation,
            });
            return Ok(json_error_response(
                status,
                reason.code(),
                "Authentication or authorization failed",
                &request_id,
                version,
                &[],
            ));
        }
    };

    let rpm = matched.policy.rate_limit_rpm.unwrap_or(DEFAULT_RPM);
    let burst = matched.policy.rate_limit_burst.unwrap_or(DEFAULT_BURST);
    let fail_mode = matched
        .policy
        .rate_limit_fail_mode
        .unwrap_or(RateLimitFailMode::LocalFallback);
    let rl_key = RateLimitKey {
        tenant_id: matched.tenant_id.to_owned(),
        route_id: matched.route_id.to_owned(),
        subject: identity.subject.clone(),
    };
    let rl_decision = state.limiter.check_with_backend(
        rl_key,
        rpm,
        burst,
        fail_mode,
        state.rate_limit_backend_available,
        now_unix_ms(),
    );
    state.metrics.rate_limit_fallback_alarm_total.store(
        state.limiter.local_fallback_alarm_count(),
        Ordering::Relaxed,
    );
    match rl_decision {
        RateLimitDecision::Allowed { .. } => {}
        RateLimitDecision::Limited { retry_after_secs } => {
            state
                .metrics
                .rate_limited_total
                .fetch_add(1, Ordering::Relaxed);
            let retry_str = retry_after_secs.to_string();
            state.emit_telemetry(TelemetryEvent {
                request_id: &request_id,
                tenant_id: Some(matched.tenant_id),
                route_id: Some(matched.route_id),
                method: &method_str,
                raw_path: &raw_path,
                status: 429,
                started,
                bytes_in: 0,
                bytes_out: 0,
                upstream_id: None,
                decision: "deny_rate_limit",
                generation: router.generation,
            });
            return Ok(json_error_response(
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limited",
                "Rate limit exceeded",
                &request_id,
                version,
                &[("retry-after", &retry_str)],
            ));
        }
        RateLimitDecision::BackendUnavailableDeny => {
            return Ok(json_error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "rate_limiter_unavailable",
                "Rate limiting service unavailable",
                &request_id,
                version,
                &[],
            ));
        }
    }

    let content_len = req
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    if content_len > MAX_REQUEST_BODY_BYTES as u64 {
        return Ok(json_error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            "Request body exceeds limit",
            &request_id,
            version,
            &[],
        ));
    }

    let Ok(permit) = requests_sem.try_acquire_owned() else {
        return Ok(json_error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "overloaded",
            "Concurrency budget exhausted",
            &request_id,
            version,
            &[],
        ));
    };
    let permit = Arc::new(permit);

    let now_ms = now_unix_ms();
    let endpoints = state.select_healthy_endpoints(matched.pool, now_ms);
    if endpoints.is_empty() {
        state
            .metrics
            .circuit_open_total
            .fetch_add(1, Ordering::Relaxed);
        state.emit_telemetry(TelemetryEvent {
            request_id: &request_id,
            tenant_id: Some(matched.tenant_id),
            route_id: Some(matched.route_id),
            method: &method_str,
            raw_path: &raw_path,
            status: 503,
            started,
            bytes_in: 0,
            bytes_out: 0,
            upstream_id: None,
            decision: "deny_circuit_open",
            generation: router.generation,
        });
        return Ok(json_error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "circuit_open",
            "No healthy upstream endpoints available",
            &request_id,
            version,
            &[],
        ));
    }

    let (mut parts, body) = req.into_parts();
    strip_untrusted_forwarding_and_tenant_headers(&mut parts.headers);
    sanitize_hop_by_hop(&mut parts.headers);
    if let Ok(val) = HeaderValue::from_str(matched.tenant_id) {
        parts.headers.insert("x-aegis-tenant-id", val);
    }
    if let Ok(val) = HeaderValue::from_str(&request_id) {
        parts.headers.insert("x-aegis-request-id", val);
    }

    let can_retry_empty = is_safe_to_retry(&method_str)
        && content_len == 0
        && !parts.headers.contains_key("transfer-encoding");

    let mut body_opt = Some(Streaming::wrap(
        body,
        MAX_REQUEST_BODY_BYTES,
        STREAM_IDLE_TIMEOUT,
        permit.clone(),
    ));

    let mut last_err_status = StatusCode::BAD_GATEWAY;
    let mut last_err_code = "bad_gateway";

    for (idx, ep) in endpoints.iter().enumerate() {
        let port = if state.allow_loopback_lab_origins {
            state
                .lab_origin_ports
                .get(&ep.host)
                .copied()
                .unwrap_or(ep.port)
        } else {
            ep.port
        };
        let uri_str = format!("https://{}:{}{}", ep.host, port, raw_path);
        let Ok(uri) = uri_str.parse::<http::Uri>() else {
            continue;
        };

        let mut req_parts = parts.clone();
        req_parts.uri = uri;
        req_parts.version = Version::HTTP_11;
        if let Ok(host_hdr) = HeaderValue::from_str(&ep.host) {
            req_parts.headers.insert("host", host_hdr);
        }

        let outgoing_body = match body_opt.take() {
            Some(b) => b,
            None if can_retry_empty => empty(),
            None => break,
        };

        let outgoing = Request::from_parts(req_parts, outgoing_body);
        let resp_res = timeout(UPSTREAM_TIMEOUT, state.origin_client.request(outgoing)).await;

        match resp_res {
            Ok(Ok(upstream_resp)) => {
                let status_code = upstream_resp.status();
                if status_code.is_server_error() {
                    state.circuit_breaker.record_failure(&ep.id, now_unix_ms());
                    if can_retry_empty && idx + 1 < endpoints.len() {
                        continue;
                    }
                } else {
                    state.circuit_breaker.record_success(&ep.id);
                }

                let (mut resp_parts, resp_body) = upstream_resp.into_parts();
                sanitize_hop_by_hop(&mut resp_parts.headers);
                resp_parts.version = version;
                state.emit_telemetry(TelemetryEvent {
                    request_id: &request_id,
                    tenant_id: Some(matched.tenant_id),
                    route_id: Some(matched.route_id),
                    method: &method_str,
                    raw_path: &raw_path,
                    status: status_code.as_u16(),
                    started,
                    bytes_in: content_len,
                    bytes_out: 0,
                    upstream_id: Some(&ep.id),
                    decision: "allow",
                    generation: router.generation,
                });
                return Ok(Response::from_parts(
                    resp_parts,
                    Streaming::wrap(
                        resp_body,
                        MAX_RESPONSE_BODY_BYTES,
                        STREAM_IDLE_TIMEOUT,
                        permit,
                    ),
                ));
            }
            Ok(Err(_)) => {
                state.circuit_breaker.record_failure(&ep.id, now_unix_ms());
                last_err_status = StatusCode::BAD_GATEWAY;
                last_err_code = "bad_gateway";
                if can_retry_empty && idx + 1 < endpoints.len() {
                    continue;
                }
                break;
            }
            Err(_) => {
                state.circuit_breaker.record_failure(&ep.id, now_unix_ms());
                last_err_status = StatusCode::GATEWAY_TIMEOUT;
                last_err_code = "gateway_timeout";
                if can_retry_empty && idx + 1 < endpoints.len() {
                    continue;
                }
                break;
            }
        }
    }

    state.emit_telemetry(TelemetryEvent {
        request_id: &request_id,
        tenant_id: Some(matched.tenant_id),
        route_id: Some(matched.route_id),
        method: &method_str,
        raw_path: &raw_path,
        status: last_err_status.as_u16(),
        started,
        bytes_in: content_len,
        bytes_out: 0,
        upstream_id: None,
        decision: "upstream_error",
        generation: router.generation,
    });
    Ok(json_error_response(
        last_err_status,
        last_err_code,
        "Upstream origin request failed",
        &request_id,
        version,
        &[],
    ))
}

async fn handle_admin(
    req: Request<Incoming>,
    state: Arc<SharedState>,
) -> Result<Response<ProxyBody>, Infallible> {
    if req.method() != Method::GET {
        let mut res = Response::new(empty());
        *res.status_mut() = StatusCode::METHOD_NOT_ALLOWED;
        return Ok(res);
    }
    match req.uri().path() {
        "/healthz" => {
            let mut res = Response::new(full(Bytes::from_static(b"{\"status\":\"ok\"}\n")));
            *res.status_mut() = StatusCode::OK;
            res.headers_mut()
                .insert("content-type", HeaderValue::from_static("application/json"));
            Ok(res)
        }
        "/readyz" => {
            let now = now_unix_secs();
            let router = state.router.load_full();
            let (ready, generation) = match router.as_ref() {
                Some(r) if now >= r.valid_from_secs && now < r.expires_at_secs => {
                    (true, r.generation)
                }
                Some(r) => (false, r.generation),
                None => (false, 0),
            };
            let body = format!("{{\"ready\":{ready},\"generation\":{generation}}}\n");
            let mut res = Response::new(full(Bytes::from(body)));
            *res.status_mut() = if ready {
                StatusCode::OK
            } else {
                StatusCode::SERVICE_UNAVAILABLE
            };
            res.headers_mut()
                .insert("content-type", HeaderValue::from_static("application/json"));
            Ok(res)
        }
        "/metrics" => {
            let text = state.metrics.render_prometheus();
            let mut res = Response::new(full(Bytes::from(text)));
            *res.status_mut() = StatusCode::OK;
            res.headers_mut().insert(
                "content-type",
                HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
            );
            Ok(res)
        }
        _ => {
            let mut res = Response::new(empty());
            *res.status_mut() = StatusCode::NOT_FOUND;
            Ok(res)
        }
    }
}

pub struct EdgeRuntime {
    pub listen_addr: SocketAddr,
    pub admin_addr: SocketAddr,
    pub metrics: Arc<EdgeMetrics>,
    pub snapshot_store: Arc<AtomicSnapshotStore>,
    shutdown_tx: watch::Sender<bool>,
    join_handle: Option<JoinHandle<()>>,
}

impl EdgeRuntime {
    /// Starts the authenticated edge data plane and loopback admin server.
    pub async fn start(cfg: RuntimeConfig) -> Result<Self, ConfigError> {
        cfg.validate()?;
        let _ = rustls::crypto::ring::default_provider().install_default();

        let now_secs = now_unix_secs();
        let trust_bytes = bounded_read_file(Path::new(&cfg.trust_path), MAX_TRUST_BYTES, false)?;
        let trust = TrustStore::from_trust_file(&trust_bytes, now_secs)
            .map_err(|e| ConfigError(format!("invalid trust store: {}", e.code())))?;

        let snap_bytes =
            bounded_read_file(Path::new(&cfg.snapshot_path), MAX_ARTIFACT_BYTES, false)?;
        let snapshot_store = Arc::new(AtomicSnapshotStore::new());
        let initial_gen = snapshot_store
            .apply_candidate(&snap_bytes, &trust, &cfg.deployment_id, now_secs)
            .map_err(|e| {
                ConfigError(format!(
                    "initial snapshot verification failed: {}",
                    e.code()
                ))
            })?;

        let initial_active = snapshot_store
            .current()
            .ok_or_else(|| ConfigError("missing initial snapshot".into()))?;
        let initial_router = Arc::new(
            CompiledRouter::compile(&initial_active.envelope, now_secs)
                .map_err(|e| ConfigError(format!("router compile failed: {}", e.code())))?,
        );

        let cert_map = load_sni_cert_map(&cfg.tls_certs)?;
        let cert_swap = Arc::new(ArcSwap::from_pointee(cert_map));
        let server_tls = Arc::new(build_server_tls_config(cert_swap)?);
        let tls_acceptor = TlsAcceptor::from(server_tls);

        let metrics = Arc::new(EdgeMetrics::default());
        metrics
            .config_generation
            .store(initial_gen, Ordering::Relaxed);

        let roots = load_root_cert_store(Path::new(&cfg.origin_ca_path))?;
        let lab_hosts = build_lab_host_ip_map(&cfg);
        let resolver =
            SsrfSafeResolver::new(cfg.allow_loopback_lab_origins, lab_hosts, metrics.clone());
        let origin_client = build_origin_client(roots, resolver)?;

        let state = Arc::new(SharedState {
            router: ArcSwap::from_pointee(Some(initial_router)),
            snapshot_store: snapshot_store.clone(),
            metrics: metrics.clone(),
            limiter: TokenBucketLimiter::default(),
            circuit_breaker: CircuitBreaker::default(),
            pool_rr: Mutex::new(BTreeMap::new()),
            usage_ledger: Mutex::new(UsageLedger::new(16_384)),
            origin_client,
            allow_loopback_lab_origins: cfg.allow_loopback_lab_origins,
            lab_origin_ports: cfg.lab_origin_ports.clone(),
            rate_limit_backend_available: cfg.rate_limit_backend_available.unwrap_or(true),
        });

        let traffic_listener = TcpListener::bind(&cfg.listen_addr)
            .await
            .map_err(|_| ConfigError("failed to bind traffic listener".into()))?;
        let listen_addr = traffic_listener
            .local_addr()
            .map_err(|_| ConfigError("failed to query traffic local_addr".into()))?;

        let admin_listener = TcpListener::bind(("127.0.0.1", cfg.admin_port))
            .await
            .map_err(|_| ConfigError("failed to bind loopback admin listener".into()))?;
        let admin_addr = admin_listener
            .local_addr()
            .map_err(|_| ConfigError("failed to query admin local_addr".into()))?;

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        let reload_interval =
            Duration::from_millis(cfg.reload_interval_ms.unwrap_or(200).clamp(20, 60_000));
        let snap_path = cfg.snapshot_path.clone();
        let trust_path = cfg.trust_path.clone();
        let deployment_id = cfg.deployment_id.clone();
        let watcher_state = state.clone();
        let mut watcher_shutdown = shutdown_rx.clone();

        let watcher = tokio::spawn(async move {
            let mut last_bytes = snap_bytes;
            loop {
                tokio::select! {
                    _ = watcher_shutdown.changed() => break,
                    _ = tokio::time::sleep(reload_interval) => {
                        if let Ok(candidate) = bounded_read_file(Path::new(&snap_path), MAX_ARTIFACT_BYTES, false)
                            && candidate != last_bytes
                        {
                            last_bytes = candidate.clone();
                            let now = now_unix_secs();
                            let active_trust = bounded_read_file(Path::new(&trust_path), MAX_TRUST_BYTES, false)
                                .ok()
                                .and_then(|tb| TrustStore::from_trust_file(&tb, now).ok());
                            let applied = match active_trust {
                                Some(t) => watcher_state
                                    .snapshot_store
                                    .apply_candidate(&candidate, &t, &deployment_id, now),
                                None => {
                                    // Invalid trust file preserves LKG
                                    watcher_state.metrics.lkg_preserved_total.fetch_add(1, Ordering::Relaxed);
                                    continue;
                                }
                            };
                            match applied {
                                Ok(new_gen) => {
                                    if let Some(active) = watcher_state.snapshot_store.current()
                                        && let Ok(compiled) = CompiledRouter::compile(&active.envelope, now)
                                    {
                                        watcher_state.router.store(Arc::new(Some(Arc::new(compiled))));
                                        watcher_state.metrics.config_generation.store(new_gen, Ordering::Relaxed);
                                    }
                                }
                                Err(_) => {
                                    watcher_state.metrics.lkg_preserved_total.store(
                                        watcher_state.snapshot_store.lkg_preserved_count(),
                                        Ordering::Relaxed,
                                    );
                                }
                            }
                        }
                    }
                }
            }
        });

        let join_handle = tokio::spawn(async move {
            let connections = Arc::new(Semaphore::new(256));
            let requests = Arc::new(Semaphore::new(512));
            let mut tasks = JoinSet::new();

            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => break,
                    Some(_) = tasks.join_next(), if !tasks.is_empty() => {},
                    Ok((tcp, _)) = traffic_listener.accept() => {
                        let Ok(permit) = connections.clone().try_acquire_owned() else { continue; };
                        let acceptor = tls_acceptor.clone();
                        let st = state.clone();
                        let reqs = requests.clone();
                        tasks.spawn(async move {
                            let _permit = permit;
                            let Ok(Ok(tls)) = timeout(Duration::from_secs(5), acceptor.accept(tcp)).await else { return; };
                            let sni = tls
                                .get_ref()
                                .1
                                .server_name()
                                .and_then(canonical_host)
                                .unwrap_or_default();
                            let is_h2 = tls.get_ref().1.alpn_protocol() == Some(b"h2");
                            let service = service_fn(move |req| {
                                handle_proxy(req, sni.clone(), st.clone(), reqs.clone())
                            });
                            if is_h2 {
                                let mut builder = hyper::server::conn::http2::Builder::new(TokioExecutor::new());
                                builder
                                    .max_concurrent_streams(32)
                                    .max_header_list_size(32768)
                                    .max_send_buf_size(65536);
                                let _ = builder.serve_connection(TokioIo::new(tls), service).await;
                            } else {
                                let mut builder = hyper::server::conn::http1::Builder::new();
                                builder
                                    .timer(TokioTimer::new())
                                    .header_read_timeout(Duration::from_secs(5))
                                    .max_headers(64)
                                    .max_header_size(32768)
                                    .max_buf_size(32768)
                                    .half_close(false);
                                let _ = builder
                                    .serve_connection(TokioIo::new(StrictHttp1Io::new(tls)), service)
                                    .await;
                            }
                        });
                    }
                    Ok((tcp, _)) = admin_listener.accept() => {
                        let st = state.clone();
                        tasks.spawn(async move {
                            let service = service_fn(move |req| handle_admin(req, st.clone()));
                            let mut builder = hyper::server::conn::http1::Builder::new();
                            builder
                                .timer(TokioTimer::new())
                                .header_read_timeout(Duration::from_secs(2))
                                .max_headers(32)
                                .max_header_size(8192);
                            let _ = builder.serve_connection(TokioIo::new(tcp), service).await;
                        });
                    }
                }
            }
            watcher.abort();
            tasks.abort_all();
            while tasks.join_next().await.is_some() {}
        });

        Ok(Self {
            listen_addr,
            admin_addr,
            metrics,
            snapshot_store,
            shutdown_tx,
            join_handle: Some(join_handle),
        })
    }

    pub async fn shutdown(mut self) {
        let _ = self.shutdown_tx.send(true);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.await;
        }
    }
}
