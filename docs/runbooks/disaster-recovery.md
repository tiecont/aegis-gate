# Disaster Recovery Runbook

**Scope:** Recovery procedures for control-plane outages, PostgreSQL loss/PITR, NATS JetStream disruption, and Redis rate-limit backend unavailability.  
**Related Docs:** [OPERATIONS.md](../OPERATIONS.md), [CONFIG_RECOVERY_RUNBOOK.md](../CONFIG_RECOVERY_RUNBOOK.md), [QUALITY_GATES.md](../QUALITY_GATES.md).

**Provisional Recovery Targets:** RPO <= 15 minutes, RTO <= 2 hours (must be validated per deployment via quarterly restore drills).

---

## 1. Control-Plane Outage (Data Plane Continuity)

AegisGate separates the hot data plane (`edge-server`) from the control plane (`control-api`, `config-publisher`, PostgreSQL, NATS, `dashboard`):

- **Edge Behavior During Control-Plane Outage:**
  - `edge-server` serves traffic continuously from its verified in-memory `CompiledRouter` and Last-Known-Good (`LKG`) snapshot as long as `now >= valid_from && now < expires_at` (`MAX_VALIDITY_SECS = 86400`, 24h) and domain ownership/trust remain valid.
  - Do **not** restart healthy `edge-server` pods unnecessarily if their snapshot files are unavailable or expired; keep existing LKG replicas serving while restoring the control plane.
- **Verification During Outage:**
  ```bash
  curl -fsS http://127.0.0.1:9100/readyz
  curl -fsS http://127.0.0.1:9100/metrics | grep -E 'aegis_edge_(config_generation|lkg_preserved_total|requests_total)'
  ```
- **Action Priority:** Restore in strict dependency order per [OPERATIONS.md](../OPERATIONS.md):
  1. Secrets, KMS/Vault access, and `TrustBundle` roots
  2. PostgreSQL (primary / PITR restore)
  3. `control-api` and `config-publisher` (outbox & artifact store)
  4. NATS JetStream (notifications / replay)
  5. Redis (global rate-limit state) and `dashboard`

---

## 2. PostgreSQL Point-In-Time Recovery (PITR) & Schema Migrations

1. **Halt Writers:** Scale `control-api` and `config-publisher` replicas to `0` (`kubectl scale deployment/aegisgate-control-api deployment/aegisgate-config-publisher --replicas=0 -n aegisgate`) so no split-brain writes occur during restore.
2. **Restore Encrypted Backup / PITR** into a clean PostgreSQL 18 instance from WAL archives prior to corruption/outage.
3. **Verify Schema & Least-Privilege Roles (`001_tenancy.sql` – `009_platform_operations.sql`):**
   - Run offline migrations with the owner/maintenance role only (never grant DDL privileges to the runtime role):
     ```bash
     control-api -migrate \
       -management-config /run/secrets/control-admin-migration.json \
       -runtime-role aegisgate_runtime \
       -maintenance-role aegisgate_maintenance
     ```
4. **Verify Monotonic Generation Anchor:**
   - Ensure the restored database `publications` / `config_rollout_state` generation is **>=** the active `aegis_edge_config_generation` currently running on edges.
   - If edge nodes hold a higher generation than the restored DB (within the RPO window), bump the DB sequence/publication generation above the highest observed edge generation before publishing new snapshots, or edges will reject lower generations as replays.
5. **Restore `control-api` and Confirm DB Metrics:**
   ```bash
   kubectl scale deployment/aegisgate-control-api --replicas=2 -n aegisgate
   curl -fsS http://127.0.0.1:8080/metrics | grep aegisgate_control_metrics_db_ok
   # Expected: aegisgate_control_metrics_db_ok 1
   ```

---

## 3. NATS JetStream Outage & Stream Replay / Re-Publish

Remember: JetStream subjects are **planner hints only** (`CONFIG_ROLLOUT_RUNBOOK.md`); edge nodes never trust JetStream payloads directly and always verify `AEGISGATE_CONFIG_V1` signatures and SHA-256 digests.

1. **Restore NATS JetStream Pod / PVC:**
   - Verify NATS health endpoint:
     ```bash
     wget -q -O - "http://127.0.0.1:8222/healthz?js-enabled-only=true"
     ```
2. **Re-Publish Current Approved Configuration:**
   - Scale `config-publisher` back up; it polls the PostgreSQL outbox and re-emits signed artifacts and JetStream notices with lease-based idempotency.
   - If all edges are stale or a fresh notice is needed after JetStream storage rebuild, trigger a fresh publication via `POST /v1/projects/{project}/publications` (or `POST /v1/projects/{project}/publications/rollback` targeting the current healthy generation) to mint a new monotonic generation and push fresh notifications.

---

## 4. Redis Outage & Rate-Limit Recovery

- While Redis is unavailable (`rate_limit_backend_available = false`), edges enforce `rate_limit_fail_mode`:
  - `local_fallback`: halves local bucket capacity and increments `aegis_edge_rate_limit_fallback_alarm_total`.
  - `closed`: returns `503 Service Unavailable` with zero origin dispatches.
- Restore Redis (`redis-cli --no-auth-warning ping` -> `PONG`), confirm `aegis_edge_rate_limit_fallback_alarm_total` stops incrementing, and verify normal `429` burst behavior resumes.

---

## 5. Post-Incident Verification Checklist

Run and record outputs before closing the incident:

- [ ] **Control API:** `GET /healthz` returns `alive` and `aegisgate_control_metrics_db_ok == 1`.
- [ ] **Config Publisher:** `GET /healthz` returns `alive` and `aegisgate_publisher_ready == 1` with `outcome="error"` not rising.
- [ ] **Edge Data Plane:** `GET /readyz` returns `{"ready":true,"generation":<N>}` across all replicas; `aegisgate_control_drifting_nodes == 0`.
- [ ] **Snapshot Integrity:** `config-agent verify-snapshot <snapshot> <trust> <deployment-id>` exits `0`.
- [ ] **Usage Ledger Dedupe:** Confirm `aegisgate_control_usage_ingested_total` processes backlog without duplicate billing (`IngestUsage` idempotency keys intact).
- [ ] **TLS & Auth Spot Check:** Confirm valid JWT/API key returns `200`, invalid returns `401`, and SNI mismatch returns `421`.
