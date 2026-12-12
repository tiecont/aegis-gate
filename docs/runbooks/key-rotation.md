# Key, Certificate & Token Rotation Runbook

**Scope:** Zero-downtime rotation of Ed25519 snapshot signing keys (`TrustBundle`), TLS leaf certificates, tenant API keys, and internal service bearer tokens.  
**Related Docs:** [CONFIG_PROTOCOL.md](../CONFIG_PROTOCOL.md), [CONFIG_ROLLOUT_RUNBOOK.md](../CONFIG_ROLLOUT_RUNBOOK.md), [Incident Response](incident-response.md).

> [!IMPORTANT]
> Never embed keys, passwords, or private key material in Docker images, ConfigMaps, Git commits, or command-line flags. Always mount secrets via `/run/secrets/...` (owner-only `0600` regular files, no symlinks) or Kubernetes Secrets backed by an external KMS/Vault.

---

## 1. Ed25519 Snapshot Signing Key Overlap & Rotation

`edge-server` (`apps/edge/edge-types/src/snapshot.rs`) validates snapshots against a signed/pinned `TrustBundle` (`AEGISGATE_TRUST_V1`) enforcing:
- Maximum key validity: `MAX_KEY_VALIDITY_SECS = 2592000` (30 days).
- Maximum overlap window: `MAX_KEY_OVERLAP_SECS = 86400` (24 hours).
- Snapshots cannot bootstrap or resurrect retired trust keys; `TrustStore` must be provisioned out-of-band via `trust_path`.

### Planned Overlap Rotation (Zero Downtime)

1. **Generate Replacement Keypair** in your KMS / offline HSM / secret manager (Ed25519). Store the private key exclusively in the `config-publisher` secret mount (`/run/secrets/signing-key.pem`, mode `0600`) under a new `signing_key_id` (e.g., `snap-k2`).
2. **Publish Overlapping `TrustBundle` (`NotBefore` / `NotAfter` <= 24h overlap):**
   - Keep the current active key (`snap-k1`) and add `snap-k2` with overlapping validity <= 24h (`MAX_KEY_OVERLAP_SECS`).
   - Distribute the updated `TrustBundle` file to every `edge-server` (`trust_path`) and `config-publisher`.
   - Verify offline before activating:
     ```bash
     config-agent verify-snapshot /etc/aegisgate/snapshot.json /etc/aegisgate/trust.json "<deployment-id>"
     ```
3. **Switch `config-publisher` Signer Identity:**
   - Update `signing_key_id` and `signing_key_file` in `config-publisher` configuration to `snap-k2` and restart/roll `config-publisher`.
4. **Publish a New Approved Snapshot Generation:**
   - Trigger preview & approval (`POST /v1/projects/{project}/publications`) so `config-publisher` signs a fresh monotonic generation with `snap-k2`.
   - Confirm all edge replicas apply the new generation (`aegis_edge_config_generation` increments; `aegisgate_control_drifting_nodes == 0`).
5. **Retire Old Key (`snap-k1`):**
   - Once all edges report the `snap-k2` generation, publish a follow-up `TrustBundle` listing `snap-k1` as retired/removed.
   - Note: Retiring the *only* active key intentionally causes `edge-server` unreadiness on next verification; never retire `snap-k1` before confirming `snap-k2` is active fleet-wide.

---

## 2. TLS Leaf Certificate Rotation

`control-api` tracks certificate metadata and expiry (`aegisgate_control_expiring_certificates` counts active/pending certs expiring within 30 days). `edge-server` validates SANs against `tls_certs[].hostname` (`load_sni_cert_map`) and requires `cert_path` (no group/world write) and `key_path` (owner-only `0600`).

### Rotation Procedure

1. **Issue / Renew Leaf Certificate** via ACME or internal PKI, verifying SANs match the canonical lowercase domain hostname.
2. **Register Rotation in `control-api`:**
   ```bash
   curl -fsS --cacert /run/secrets/control-ca.pem \
     -X POST "https://control-api.internal:8443/v1/projects/${PROJECT_ID}/certificates/${CERT_ID}/rotate" \
     -H "Cookie: __Host-aegis-session=${SESSION_COOKIE}; __Host-aegis-csrf=${CSRF_TOKEN}" \
     -H "Origin: https://dashboard.example" \
     -H "X-CSRF-Token: ${CSRF_TOKEN}" \
     -H "Idempotency-Key: cert-rotate-${RANDOM_UUID}" \
     -H "Content-Type: application/json" \
     -d '{
       "fingerprint_sha256": "<64-hex-sha256>",
       "subject_alt_names": ["api.tenant.example"],
       "issuer": "Aegis Production CA",
       "not_before": "2026-12-12T00:00:00Z",
       "not_after": "2027-03-12T00:00:00Z",
       "secret_ref": "k8s://aegisgate/edge-tls-api-tenant-v2"
     }'
   ```
3. **Update Mounted Secret Files & Roll Edge Pods:**
   - Update the Kubernetes Secret / Docker secret referenced by `tls_certs[].cert_path` and `tls_certs[].key_path` (`0600`).
   - Perform a rolling restart of `edge-server` (`kubectl rollout restart deployment/aegisgate-edge -n aegisgate`), respecting `PodDisruptionBudget` (`minAvailable` / `maxUnavailable`).
4. **Verify:**
   - Check `openssl s_client -connect <edge-host>:443 -servername <hostname>` displays the new serial/fingerprint.
   - Confirm `aegisgate_control_expiring_certificates` drops to `0`.

---

## 3. Tenant API Key Rotation & Revocation

Edge verifies API keys via constant-time SHA-256 hash comparison (`policy_engine::auth`) stored in the signed snapshot (`api_key_hashes`). Plaintext keys are never stored in snapshots or logs.

1. **Create Replacement API Key** via Dashboard (`/console/policies`) or `POST /v1/projects/{project}/api-keys` (save the one-time returned secret securely in the caller's vault).
2. **Publish & Verify Cutover:** Approve a new publication (`POST /v1/projects/{project}/publications`) so edges accept both old and new hashes during client cutover.
3. **Revoke Old API Key:**
   ```bash
   curl -fsS --cacert /run/secrets/control-ca.pem \
     -X POST "https://control-api.internal:8443/v1/projects/${PROJECT_ID}/api-keys/${OLD_KEY_ID}/revoke" \
     -H "Cookie: __Host-aegis-session=${SESSION_COOKIE}; __Host-aegis-csrf=${CSRF_TOKEN}" \
     -H "Origin: https://dashboard.example" \
     -H "X-CSRF-Token: ${CSRF_TOKEN}" \
     -H "Idempotency-Key: apikey-revoke-${RANDOM_UUID}"
   ```
4. **Publish Removal Snapshot:** Approve a new publication so the revoked hash is removed from all edge nodes, and verify `401` on the old key via synthetic check.

---

## 4. Internal Node Bearer Token Rotation (`InternalToken`)

`control-api` authenticates `/v1/internal/nodes/heartbeat` and `/v1/internal/usage` using a high-entropy bearer token (`>= 32` bytes, constant-time SHA-256 comparison; fails closed if unset or `< 32` bytes).

1. **Generate New >= 32-Byte Token:**
   ```bash
   openssl rand -base64 36 | tr -d '\n' > /tmp/new-internal-token && chmod 0600 /tmp/new-internal-token
   ```
   *(Write directly into your KMS/Kubernetes Secret; never commit to disk/git.)*
2. **Update Secret & Roll:**
   - Update the Kubernetes Secret mounted at `/run/secrets/internal-token` (`0600`).
   - Roll `control-api` first (`kubectl rollout restart deployment/aegisgate-control-api -n aegisgate`), then roll internal heartbeat/usage callers so mismatched tokens are rejected cleanly during the brief cutover without bypassing auth.
3. **Verify:** Confirm `POST /v1/internal/nodes/heartbeat` returns `200` with the new token and `401` with the previous token.
