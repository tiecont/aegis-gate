# Configuration Rollback Runbook

**Scope:** Safely reverting a broken, misconfigured, or regressing configuration snapshot while preserving monotonic generation ordering and Last-Known-Good (LKG) guarantees.  
**Related Docs:** [CONFIG_ROLLOUT_RUNBOOK.md](../CONFIG_ROLLOUT_RUNBOOK.md), [CONFIG_RECOVERY_RUNBOOK.md](../CONFIG_RECOVERY_RUNBOOK.md), [Incident Response](incident-response.md).

---

## 1. Core Guarantees

- **Monotonic Generations:** AegisGate never rewinds `generation` numbers or mutates historical signed artifacts. Rollback copies an earlier approved payload into a **new, strictly higher** monotonic generation (`gen N -> gen N+1`), re-validates domain ownership and references, signs it with the active Ed25519 key, and rolls it out through the normal verified path.
- **LKG Preservation:** If a candidate snapshot has an invalid signature, corrupted JCS digest, expired domain/trust, or replayed/lower generation, `edge-server` rejects it, preserves its active `CompiledRouter`, and increments `aegis_edge_lkg_preserved_total`.

---

## 2. Dashboard 1-Click Rollback (`/console/releases`)

1. Open the operator console at `/console/releases` and select the target project.
2. Inspect the **Publication Preview** (`GET /v1/projects/{project}/publications/preview`) and recent release generations to identify the last healthy `generation` number.
3. Choose **Rollback** for the target earlier generation and set a valid `ttl_seconds` (`60` to `86400`, recommended `3600`–`86400`).
4. Confirm the preview diff; the BFF (`POST /api/console/projects/{project}/publications/rollback`) forwards the request with `Origin`, `X-CSRF-Token`, and a fresh `Idempotency-Key` to `control-api`.
5. Monitor `config-publisher` and edge node generations until all nodes reach the newly minted generation.

---

## 3. CLI / API Rollback Procedure (`POST /v1/projects/{project}/publications/rollback`)

If the Dashboard UI is unavailable, invoke `control-api` directly over the private management network:

```bash
# 1. Inspect current publication preview / active generation
curl -fsS --cacert /run/secrets/control-ca.pem \
  "https://control-api.internal:8443/v1/projects/${PROJECT_ID}/publications/preview" \
  -H "Cookie: __Host-aegis-session=${SESSION_COOKIE}"

# 2. Trigger monotonic rollback to target earlier generation (e.g. generation=4)
curl -fsS --cacert /run/secrets/control-ca.pem \
  -X POST "https://control-api.internal:8443/v1/projects/${PROJECT_ID}/publications/rollback" \
  -H "Cookie: __Host-aegis-session=${SESSION_COOKIE}; __Host-aegis-csrf=${CSRF_TOKEN}" \
  -H "Origin: https://dashboard.example" \
  -H "X-CSRF-Token: ${CSRF_TOKEN}" \
  -H "Idempotency-Key: rollback-gen4-$(date +%s)" \
  -H "Content-Type: application/json" \
  -d '{"generation": 4, "ttl_seconds": 3600}'
```

Constraints enforced by `apps/control-api/internal/transport/publication.go`:
- `generation` must be `>= 1` and `<= 9007199254740991`.
- `ttl_seconds` must be between `60` and `86400`.
- `Idempotency-Key` header must be single-valued (`8–128` chars).

---

## 4. Verification on Edge & Control Plane

1. **Publisher Poll:** Confirm `config-publisher` completes the outbox job without error:
   ```bash
   curl -fsS http://127.0.0.1:9091/metrics | grep aegisgate_publisher_runs_total
   ```
2. **Edge Generation & LKG Counters:** On each edge replica (loopback admin port `9100`):
   ```bash
   curl -fsS http://127.0.0.1:9100/readyz
   # Expected: {"ready":true,"generation":<new_monotonic_gen>}

   curl -fsS http://127.0.0.1:9100/metrics | grep -E 'aegis_edge_(config_generation|lkg_preserved_total)'
   ```
   - `aegis_edge_config_generation` must equal the newly minted rollback generation.
   - `aegis_edge_lkg_preserved_total` must **not** increment on the valid rollback generation.
3. **Offline Snapshot Verification (if debugging a stuck node):**
   ```bash
   config-agent verify-snapshot /etc/aegisgate/snapshot.json /etc/aegisgate/trust.json "<deployment-id>"
   ```
4. **Fleet Convergence:** Confirm `aegisgate_control_drifting_nodes == 0` on `control-api` `/metrics`.
