# AegisGate — API Gateway & Security Platform

**Production Release `v1.0.0` Verified** — Go `1.27.5` control plane / Rust `1.99.1` (`Hyper` + `StrictHttp1Io` + `rustls`) data plane / Next.js `16` (Node `26.13.0`) operator dashboard.

> **Status:** Production Release `v1.0.0` Verified across Modules 00–12 (`C0`–`C4`). All strict-ingress (`75/75`), security/load/chaos (`C3`), supply-chain (`govulncheck`, `cargo-audit`, `npm audit`, `gitleaks`, `trivy`), and hardened production container image gates pass. Any live environment cutover remains subject to the human signoff checklist in [docs/QUALITY_GATES.md](docs/QUALITY_GATES.md).

---

## Module Status & Verification Matrix (Modules 00–12)

| Module | Scope | Status | Primary Evidence / Artifacts |
| :--- | :--- | :--- | :--- |
| **00** | Foundation, Contracts & Hygiene | **PASS** | `Makefile`, `packages/contracts/`, `scripts/contracts.test.mjs`, `scripts/verify-repo-hygiene.sh` |
| **01** | Strict-Ingress Proxy Architecture | **GO / PASS (75/75)** | [ADR-013](docs/ADR-013-hyper-strict-ingress-selection.md), [hyper-strict-h1-evaluate.json](evidence/module01-go/hyper-strict-h1-evaluate.json) |
| **02** | Tenancy & Control Plane API | **PASS** | `apps/control-api/`, `001`–`009` SQL migrations, unit + PG integration + negative tests |
| **03** | Signed Config Distribution & LKG | **PASS** | `internal/configsnapshot/`, `internal/configpublish/`, `internal/configrollout/`, `apps/config-publisher/` |
| **04** | Rust Edge HTTP Proxy & Strict Ingress | **PASS** | `apps/edge/edge-server/` (`StrictHttp1Io`, `SsrfSafeResolver`, `CircuitBreaker`) |
| **05** | TLS SNI, Domain Verification & Certs | **PASS** | `apps/edge/edge-server/src/config.rs`, `apps/control-api/internal/transport/platform.go` |
| **06** | Identity, JWT/JWKS, API Keys & RBAC | **PASS** | `apps/edge/policy-engine/src/auth.rs`, OIDC + `__Host-` session/CSRF in `control-api` |
| **07** | Rate Limiting & Overload Protection | **PASS** | `apps/edge/policy-engine/src/ratelimit.rs` (`local_fallback` & `closed` modes) |
| **08** | Observability, Metrics & Usage Ledger | **PASS** | Prometheus `/metrics` (`edge`, `control-api`, `config-publisher`), `/v1/internal/usage` dedupe |
| **09** | Operator SaaS Dashboard & BFF | **PASS** | `apps/dashboard/` (`/console/*`, BFF session/CSRF/origin checks, strict CSP) |
| **10** | Production Packaging, K8s & Runbooks | **PASS** | `infra/docker/Dockerfile.*`, `infra/compose/compose.production.yaml`, `infra/k8s/base/`, [docs/runbooks/](docs/runbooks/) |
| **11** | Threat-Driven Security Hardening | **PASS (8/8 + 21/21)** | `apps/edge` `negative_` tests, `scripts/security-scan.sh`, [c3-validation-results.json](evidence/module11-12-validation/c3-validation-results.json) |
| **12** | Load, Chaos & Release Validation | **PASS** | `529.34 req/s` (`2,650` reqs, `0` drops across live `gen 1 -> gen 2` reload), [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) |

---

## Production Deployment Quickstart

### 1. Build Hardened Production Container Images

```bash
docker build -f infra/docker/Dockerfile.edge -t aegisgate-edge:v1.0.0 .
docker build -f infra/docker/Dockerfile.control-api -t aegisgate-control-api:v1.0.0 .
docker build -f infra/docker/Dockerfile.config-publisher -t aegisgate-config-publisher:v1.0.0 .
docker build -f infra/docker/Dockerfile.dashboard -t aegisgate-dashboard:v1.0.0 .
```

### 2. Docker Compose Production Reference

Provide a secrets directory (`AEGIS_SECRETS_DIR`) with `0400`/`0444` files (never committed to Git) and required environment variables, then validate and start:

```bash
export AEGIS_SECRETS_DIR=/etc/aegisgate/secrets
export AEGIS_POSTGRES_DB=aegisgate
export AEGIS_POSTGRES_USER=aegisgate_runtime
export AEGIS_CONTROL_API_URL=https://control-api.internal:8080

docker compose -f infra/compose/compose.production.yaml config
docker compose -f infra/compose/compose.production.yaml up -d
```

### 3. Kubernetes (Kustomize Base)

Provision the cluster secrets documented in [infra/k8s/README.md](infra/k8s/README.md), then render and apply:

```bash
kubectl create namespace aegisgate
kubectl kustomize infra/k8s/base
kubectl apply -k infra/k8s/base
```

---

## Local CI & Security Gate Commands

```bash
# 1. Bootstrap pinned local toolchains (Go 1.27.5, Rust 1.99.1, Node 26.13.0)
make bootstrap

# 2. Run full verification suite (fmt, lint, unit, build, Compose integration, negative security, gate selftest)
flock /tmp/aegisgate-sprint02-fixtures.lock bash -euo pipefail -c '
  trap "make dev-down" EXIT
  make fixture-images && make check && make security-scan
'

# 3. Verify repository hygiene (zero forbidden tracked artifacts, keys, or oversized files)
bash scripts/verify-repo-hygiene.sh
```

---

## Architecture, Evidence & Operational Documentation

- **Release Notes & Status:** [CHANGELOG.md](CHANGELOG.md), [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md)
- **ADRs & Architecture:** [ADR-013 (Hyper + StrictHttp1Io)](docs/ADR-013-hyper-strict-ingress-selection.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/CONFIG_PROTOCOL.md](docs/CONFIG_PROTOCOL.md), [docs/QUALITY_GATES.md](docs/QUALITY_GATES.md)
- **Verification Evidence:** [evidence/module01-go/](evidence/module01-go/), [evidence/module11-12-validation/](evidence/module11-12-validation/)
- **Operational Runbooks (`docs/runbooks/`):**
  - [Incident Response](docs/runbooks/incident-response.md)
  - [Key, Certificate & Token Rotation](docs/runbooks/key-rotation.md)
  - [Configuration Rollback](docs/runbooks/config-rollback.md)
  - [Disaster Recovery](docs/runbooks/disaster-recovery.md)
- **Local Development:** [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md), [MASTER_AGENT_PLAN.md](MASTER_AGENT_PLAN.md)
