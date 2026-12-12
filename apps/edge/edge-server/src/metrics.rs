//! Atomic runtime counters and Prometheus text exposition.

use std::{
    fmt::Write,
    sync::atomic::{AtomicU64, Ordering},
};

#[derive(Default)]
pub struct EdgeMetrics {
    pub requests_total: AtomicU64,
    pub auth_denied_total: AtomicU64,
    pub rate_limited_total: AtomicU64,
    pub ssrf_blocked_total: AtomicU64,
    pub circuit_open_total: AtomicU64,
    pub config_generation: AtomicU64,
    pub lkg_preserved_total: AtomicU64,
    pub rate_limit_fallback_alarm_total: AtomicU64,
}

impl EdgeMetrics {
    pub fn render_prometheus(&self) -> String {
        let mut out = String::with_capacity(1024);
        let reqs = self.requests_total.load(Ordering::Relaxed);
        let auth = self.auth_denied_total.load(Ordering::Relaxed);
        let rl = self.rate_limited_total.load(Ordering::Relaxed);
        let ssrf = self.ssrf_blocked_total.load(Ordering::Relaxed);
        let cb = self.circuit_open_total.load(Ordering::Relaxed);
        let generation = self.config_generation.load(Ordering::Relaxed);
        let lkg = self.lkg_preserved_total.load(Ordering::Relaxed);
        let rl_alarm = self.rate_limit_fallback_alarm_total.load(Ordering::Relaxed);

        let _ = writeln!(
            out,
            "# HELP aegis_edge_requests_total Total requests received by edge data plane."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_requests_total counter");
        let _ = writeln!(out, "aegis_edge_requests_total {reqs}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_auth_denied_total Total requests denied by authentication/authorization."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_auth_denied_total counter");
        let _ = writeln!(out, "aegis_edge_auth_denied_total {auth}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_rate_limited_total Total requests rejected by rate limiter."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_rate_limited_total counter");
        let _ = writeln!(out, "aegis_edge_rate_limited_total {rl}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_ssrf_blocked_total Total upstream dial attempts blocked by SSRF policy."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_ssrf_blocked_total counter");
        let _ = writeln!(out, "aegis_edge_ssrf_blocked_total {ssrf}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_circuit_open_total Total requests rejected due to open upstream circuit."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_circuit_open_total counter");
        let _ = writeln!(out, "aegis_edge_circuit_open_total {cb}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_config_generation Active verified configuration snapshot generation."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_config_generation gauge");
        let _ = writeln!(out, "aegis_edge_config_generation {generation}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_lkg_preserved_total Total failed config reloads where LKG was retained."
        );
        let _ = writeln!(out, "# TYPE aegis_edge_lkg_preserved_total counter");
        let _ = writeln!(out, "aegis_edge_lkg_preserved_total {lkg}");

        let _ = writeln!(
            out,
            "# HELP aegis_edge_rate_limit_fallback_alarm_total Rate limiter local fallback activations."
        );
        let _ = writeln!(
            out,
            "# TYPE aegis_edge_rate_limit_fallback_alarm_total counter"
        );
        let _ = writeln!(out, "aegis_edge_rate_limit_fallback_alarm_total {rl_alarm}");

        out
    }
}
