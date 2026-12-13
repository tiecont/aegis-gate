# Changelog

All notable changes to AegisGate are documented in this file.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] — 2026-12-13

Enterprise Gateway Portal & Telemetry Console Release `v2.0.0`.

### Added
- **Enterprise Edge Gateway Portal (`apps/dashboard/app/page.tsx`):**
  - Redesigned `/` into an Obsidian Dark gateway portal featuring a geometric shield mark, `v2.0.0` product badge, primary `Open Operator Console →` CTA, inline SVG architecture topology diagram, 4-card verified runtime capabilities grid (`75/75 Strict-Ingress HTTP/1.1`, `Ed25519 Signed Hot-Reload`, `Fail-Closed Auth & Rate Limits`, `SSRF-Hardened Upstream Dialer`), and a fail-closed Runtime Posture strip rendering immutable `foundation` invariants.
- **Pure-SVG Telemetry & Fleet Visualizers (`apps/dashboard/components/console/TelemetryCharts.tsx`, `apps/dashboard/lib/telemetry.ts`):**
  - Added pure-React inline `<svg>` charts with zero external charting dependencies: `TrafficTrendChart` (dual-series area/line + 4xx/5xx error bars with hover readout and honest empty-state grid), `FleetHealthRing` (radial donut gauge for Synced / Drifted / LKG edge nodes), `StatusBreakdownBar` (`2xx` / `4xx` / `5xx` proportional bar), and `RouteActivityBadge`.
  - Extracted pure chart normalization and SVG geometry helpers into `apps/dashboard/lib/telemetry.ts` with unit tests in `apps/dashboard/tests/unit.test.mjs`.
- **Obsidian Dark / Light Paper Theme & Console UX (`apps/dashboard/app/styles.css`, `apps/dashboard/components/console/`):**
  - Implemented Obsidian Dark default theme (`#090B10` canvas, `#11151E` surface cards, `#14B8A6` teal accent) with `localStorage`-persisted Light Paper theme toggle (`[data-theme="light"]`) in `ConsoleShell`.
  - Added responsive mobile navigation drawer in `ConsoleShell` for `390×844` viewports without horizontal overflow.
  - Integrated telemetry charts into `OverviewClient` and `ObservabilityClient`, added client-side search/filter inputs and `CopyButton` controls (`CopyButton.tsx`) across console views, and added a visual **Signed Release Lineage Timeline** to `ReleasesClient`.

### Changed
- Extended `getConsoleOverview` (`apps/dashboard/lib/control-api.mjs` and `apps/dashboard/lib/control-api.d.mts`) to include normalized `routes` and `usage` payloads (supporting both `total_requests` and `request_count` / `status_2xx` / `status_4xx` / `status_5xx` telemetry counters).
- Included `components` in `apps/dashboard/package.json` `fmt` and `fmt:check` scripts.

## [1.0.0] — 2026-12-12

Production Release `v1.0.0` completing Milestones `C0`–`C4` across Modules 00–12.

### Added

#### `C4` — Production Packaging, Kubernetes Topology & Operational Runbooks (Module 10 & Release)
- **Hardened Multi-Stage Dockerfiles (`infra/docker/`):**
  - `infra/docker/Dockerfile.edge`: `rust:1.99.1-slim` `--release --locked` build of `edge-server` & `config-agent` onto `gcr.io/distroless/cc-debian13:nonroot` (`nonroot`, read-only filesystem friendly, `ENTRYPOINT ["/usr/local/bin/edge-server"]`, `CMD ["--check"]`).
  - `infra/docker/Dockerfile.control-api`: `golang:1.27.5-alpine` static `CGO_ENABLED=0` build onto `gcr.io/distroless/static-debian13:nonroot`.
  - `infra/docker/Dockerfile.config-publisher`: `golang:1.27.5-alpine` static `CGO_ENABLED=0` build onto `gcr.io/distroless/static-debian13:nonroot`.
  - `infra/docker/Dockerfile.dashboard`: multi-stage Node `26.13.0` (`npm ci --ignore-scripts`, `npm run build`, `npm prune --omit=dev --ignore-scripts`) onto hardened non-root `node:26.13.0-alpine` (patched OS packages, stripped `npm`/`npx`/`corepack`/`yarn`, built-in `HEALTHCHECK`).
- **Production Compose Reference (`infra/compose/compose.production.yaml`):**
  - Hardened service topology (`edge-server`, `control-api`, `config-publisher`, `dashboard`, `postgres`, `redis`, `nats`) with non-root UIDs, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `tmpfs`, `${...:?}` env/secret placeholders, healthchecks, isolated `edge_ingress` vs `internal: true` `backend` networks, and loopback-bound admin ports.
- **Kubernetes Kustomize Base (`infra/k8s/base/`):**
  - Deployments, ClusterIP/LoadBalancer Services, and `automountServiceAccountToken: false` ServiceAccounts for `edge`, `control-api`, `config-publisher`, and `dashboard` (`runAsNonRoot: true`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities: { drop: ["ALL"] }`, `seccompProfile: RuntimeDefault`).
  - Default-deny `NetworkPolicy` baseline (`default-deny-all`) with explicit allow flows (`edge`, `dashboard`, `control-api`, `config-publisher`, DNS) blocking RFC1918/loopback/metadata (`169.254.0.0/16`) from edge origin egress.
  - `PodDisruptionBudget` and `HorizontalPodAutoscaler` (`autoscaling/v2`) definitions for `edge`, `control-api`, and `dashboard`.
- **Operational Runbooks (`docs/runbooks/`):**
  - `docs/runbooks/incident-response.md` — SEV-1–SEV-4 triage, edge/control `/metrics` diagnostics, secret/key leak containment, and tenant isolation incident workflow.
  - `docs/runbooks/key-rotation.md` — Ed25519 `TrustBundle` overlap rotation (`<= 24h`), TLS leaf certificate rotation, API key rotation/revocation, and internal node bearer token rotation.
  - `docs/runbooks/config-rollback.md` — Dashboard `/console/releases` and API monotonic generation rollback (`POST /v1/projects/{project}/publications/rollback`) with edge LKG verification.
  - `docs/runbooks/disaster-recovery.md` — Control-plane outage LKG continuity, PostgreSQL PITR/migrations, NATS JetStream replay/re-publish, Redis outage recovery, and post-incident checklist.

#### `C3` — Security Hardening, Load & Chaos Validation (Modules 11–12)
- Verified release `edge-server` via `scripts/c3-load-chaos-verify.mjs` (`evidence/module11-12-validation/c3-validation-results.json`):
  - **Load & Zero-Drop Atomic Reload (`gen 1 -> gen 2`):** 2,650 HTTPS requests across 8 workers in 5.006s (`529.34 req/s`, `p50=14.106ms`, `p95=28.946ms`, `p99=36.062ms`, `peak_rss_bytes=8,282,112`, `0` dropped requests).
  - **Chaos Drills:** Tampered/replayed snapshot LKG preservation (`aegis_edge_lkg_preserved_total`), rate-limit burst enforcement + Redis-unavailable `local_fallback`/`closed` modes, and origin outage `CircuitBreaker` trip (`503`) + recovery (`200`).
  - **Negative Security Suite (`8/8` PASS):** Forged/alg:none/expired/missing JWT, invalid API key, SNI/Host mismatch (`421`), HTTP/1.1 CL+TE smuggling (`400`), and `#fragment` target (`400`) all produced `0` origin dispatches/bytes/parse errors with runtime secret redaction verified.

#### `C2` — Production Data Plane, Control Plane & Operator Dashboard (Modules 04–09)
- **Rust Data Plane (`apps/edge/`):** Hyper `1.12.0` + `StrictHttp1Io` + rustls SNI dynamic TLS, RFC 8785 JCS signed snapshot verification (`AEGISGATE_CONFIG_V1`) & `TrustBundle` (`AEGISGATE_TRUST_V1`), dial-time `SsrfSafeResolver`, JWT/JWKS + constant-time SHA-256 API key authentication, token-bucket rate limiting with fail-closed/local-fallback modes, `CircuitBreaker`, bounded `UsageLedger`, and loopback `/healthz`, `/readyz`, `/metrics`.
- **Go Control Plane (`apps/control-api/`, `apps/config-publisher/`, `internal/`):** Multi-tenant PostgreSQL store (`001`–`009` migrations, least-privilege roles), OIDC + `__Host-` session/CSRF protection, certificate inventory & rotation, API key lifecycle, rate-limit policies, node heartbeat & deduplicated usage ingestion (`/v1/internal/*`), transactional publication & rollback outbox, NATS JetStream + mTLS artifact distribution, and Prometheus `/metrics`.
- **Next.js Operator Console (`apps/dashboard/`):** Server-side BFF (`lib/control-api.mjs`, `lib/bff.ts`) with strict CSP/security headers and operator views (`/console`, `/console/domains`, `/console/routes`, `/console/policies`, `/console/releases`, `/console/observability`).

#### `C1` — Strict-Ingress Architecture Gate (Module 01 GO)
- **ADR-013 (`docs/ADR-013-hyper-strict-ingress-selection.md`):** Selected Hyper (`1.12.0`) + Tokio (`1.54.1`) + rustls (`0.23.46`) + `StrictHttp1Io` (`httparse 1.10.1`), achieving **75/75 PASS** on the unchanged strict-ingress corpus (`evidence/module01-go/hyper-strict-h1-evaluate.json`), unlocking Modules 04–12.

#### `C0` — Foundation, Tenancy, Signed Config & Supply-Chain Hygiene (Modules 00, 02, 03)
- Repository layout, pinned toolchains (Go `1.27.5`, Rust `1.99.1`, Node `26.13.0`), OpenAPI/JSON-Schema contract generation & parity tests, disposable local fixture lab (`infra/compose/compose.yaml`), Ed25519 signed config snapshots (`AEGISGATE_CONFIG_V1`), encrypted LKG checkpoints, and `scripts/security-scan.sh` (`govulncheck`, `cargo-audit`, `npm audit`, `gitleaks`, `trivy`, `verify-repo-hygiene.sh`).
