# Incident Response Runbook

**Scope:** Production operations for AegisGate (`edge-server`, `control-api`, `config-publisher`, `dashboard`, PostgreSQL, Redis, and NATS JetStream).  
**Related Docs:** [OPERATIONS.md](../OPERATIONS.md), [THREAT_MODEL.md](../THREAT_MODEL.md), [Key Rotation](key-rotation.md), [Config Rollback](config-rollback.md), [Disaster Recovery](disaster-recovery.md).

---

## 1. Severity Triage Matrix

| Severity | Criteria | Initial Response SLA | Escalation |
| :--- | :--- | :--- | :--- |
| **SEV-1 (Critical)** | Total customer traffic outage, widespread 5xx across multiple edge replicas, confirmed cross-tenant leak, signing key / internal token compromise, or active unmitigated TLS/auth bypass | **<= 5 min** | Page Primary On-Call + Security Lead + Platform Owner |
| **SEV-2 (High)** | Single-AZ degradation, sustained 429/503 spike (`aegis_edge_circuit_open_total` or `aegis_edge_rate_limit_fallback_alarm_total` rising), control plane unreachable with stale config approaching expiry, certificate expiry < 7 days | **<= 15 min** | Page Primary On-Call + Secondary |
| **SEV-3 (Medium)** | Single origin pool unhealthy, `aegisgate_control_drifting_nodes > 0`, publisher retry backlog, dashboard BFF degraded while data plane healthy | **<= 1 hour** | Platform Team Ticket + Slack Incident Channel |
| **SEV-4 (Low)** | Non-critical UI glitch, certificate expiring in 15–30 days (`aegisgate_control_expiring_certificates`), minor telemetry lag | **Next business day** | Backlog Ticket |

---

## 2. Immediate Triage & Diagnostics (`/metrics`, `/readyz`, `/healthz`)

### 2.1 Edge Data Plane Diagnostics (Loopback Admin Listener)

From inside the edge pod or local host loopback (`127.0.0.1:<admin_port>`, default `9100`):

```bash
# Check process liveness and active signed snapshot generation
curl -fsS http://127.0.0.1:9100/healthz
curl -fsS http://127.0.0.1:9100/readyz

# Inspect Prometheus counters for auth, rate limits, SSRF, circuits, and LKG
curl -fsS http://127.0.0.1:9100/metrics
```

Key signals to evaluate immediately:
- **DDoS / Flood / Rate-Limit Spike:**
  - `aegis_edge_requests_total` vs `aegis_edge_rate_limited_total` rising sharply.
  - `aegis_edge_rate_limit_fallback_alarm_total > 0`: Redis rate-limit backend unavailable; edge has fallen back to `local_fallback` (halved per-node cap) or `closed` (`503`).
  - *Action:* Remember a single VPS/edge pod cannot absorb volumetric L3/L4 DDoS alone; engage upstream L3/L4 scrubbing/WAF provider and verify `rate_limit_fail_mode` policy.
- **Auth Spike / Credential Stuffing / Token Abuse:**
  - `aegis_edge_auth_denied_total` spiking (`401`/`403` responses with zero origin dispatches).
  - Verify `X-Request-ID` in structured edge logs (note: `edge-server` redacts tokens/secrets before logging).
  - *Action:* Confirm `aegis_edge_requests_total - aegis_edge_auth_denied_total` shows unauthorized requests are not reaching origins; revoke compromised API keys via [Key Rotation](key-rotation.md).
- **SSRF / Malicious Upstream Probes:**
  - `aegis_edge_ssrf_blocked_total > 0`: `SsrfSafeResolver` blocked dial attempts to loopback, link-local (`169.254.0.0/16`), or private/reserved ranges.
  - *Action:* Audit recent route/origin-pool revisions in `GET /v1/projects/{project}/audit` and reject or roll back unsafe config.
- **Upstream Origin Outage / Circuit Breaker:**
  - `aegis_edge_circuit_open_total` incrementing (`503` fast-fail after consecutive upstream failures).
  - *Action:* Inspect origin health before resetting or modifying pool endpoints.

### 2.2 Control Plane & Publisher Diagnostics

```bash
# Control API health and platform metrics (loopback / private admin network)
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/metrics | grep -E 'aegisgate_control_(drifting_nodes|lkg_nodes|expiring_certificates|metrics_db_ok)'

# Config Publisher health and poll metrics
curl -fsS http://127.0.0.1:9091/healthz
curl -fsS http://127.0.0.1:9091/metrics | grep -E 'aegisgate_publisher_'
```

---

## 3. Secret / Key Leak Emergency Containment

If an Ed25519 snapshot signing key, TLS private key, API key, PostgreSQL credential, or internal node bearer token is suspected leaked:

1. **Contain Immediately (Do NOT delete audit logs):**
   - **Signing Key Leak:** Immediately distribute an updated `TrustBundle` (`AEGISGATE_TRUST_V1`) retiring the compromised `signing_key_id` and introducing a replacement key, then publish a new approved snapshot signed by the replacement key. See [Key Rotation §1](key-rotation.md#1-ed25519-snapshot-signing-key-overlap--rotation).
   - **TLS Leaf Key Leak:** Rotate the certificate via `POST /v1/projects/{project}/certificates/{id}/rotate` (or revoke at ACME/CA), publish a new configuration generation, and roll edge pods to reload `tls_certs`.
   - **API Key Leak:** Revoke immediately via `POST /v1/projects/{project}/api-keys/{id}/revoke` (requires `Idempotency-Key`, `X-CSRF-Token`, same-origin) and publish a new snapshot generation so edge nodes drop the revoked SHA-256 hash.
   - **Internal Bearer Token Leak (`InternalToken`):** Rotate the token mounted at `/run/secrets/internal-token` across `control-api` and heartbeat/usage emitters (`>= 32` bytes), rolling `control-api` first or using dual-slot cutover window.
   - **Control-Plane Unreachable:** Remove affected edge/control endpoints via upstream L4 load balancer / DNS / NetworkPolicy (`infra/k8s/base/network-policies.yaml`) until trust roots are updated.
2. **Preserve Forensics:** Capture container logs, PostgreSQL `audit` rows (`GET /v1/organizations/{org}/audit`), and snapshot checksums before rotating DB/session secrets.
3. **Verify Containment:** Confirm `aegis_edge_config_generation` has advanced past the compromised generation on every node (`aegisgate_control_drifting_nodes == 0`).

---

## 4. Tenant Isolation Incident Procedure

AegisGate enforces tenant isolation via SNI-to-Host exact matching (`421 Misdirected Request`), route/policy compilation scoped per `tenant_id`, untrusted forwarding/tenant header stripping (`x-tenant-id`, `x-aegis-tenant-id`, `x-forwarded-*`), and PostgreSQL RLS/project scoping.

If a cross-tenant routing anomaly or unexpected header exposure is suspected:

1. **Freeze Publications:** Suspend pending approvals in `control-api` and pause `config-publisher` scaling if needed while preserving current LKG on edges.
2. **Isolate Affected Tenant/Route:**
   - Retire the suspect route via `POST /v1/projects/{project}/routes/{id}/retire` (with `If-Match` generation header) or execute a rollback to a known clean generation via [Config Rollback](config-rollback.md).
3. **Verify Edge Enforcement:**
   - Confirm SNI/Host mismatch returns `421` and malformed HTTP/1.1 framing returns `400` with zero origin dispatches.
   - Inspect `config-agent verify-snapshot <snapshot-path> <trust-file> <deployment-id>` offline to confirm `tenant_id` ownership references across domains, pools, policies, and routes.
4. **Notify & Remediate:** Follow [OPERATIONS.md](../OPERATIONS.md) postmortem steps; add a regression case to the negative security suite before resuming normal deployments.
