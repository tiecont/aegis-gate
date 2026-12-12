# ADR-013: Hyper + `StrictHttp1Io` Strict-Ingress Selection (Module 01 GO)

- **Status:** **ACCEPTED / EFFECTIVE** (supersedes `Module 01 NO-GO` in prior sprint records; unlocks Modules 04–12)
- **Baseline:** `origin/main` `904a857ec3bc57cd977d63e2518a8dc61250a247` (`2026-12-12`)
- **Affected Modules:** Module 01 (`GO`), unlocks Modules 04–12

## 1. Context & Root Cause of Prior `70/75` Hyper Result

Prior feasibility testing of the Hyper candidate (`spikes/hyper/src/main.rs`) achieved `70/75` on the immutable strict-ingress corpus (`spikes/edge-comparison/manifest.json` + `spikes/edge-comparison/supplemental.mjs`), failing 5 cases because `hyper` `1.12.0` (`http1`) applies two permissive behaviors before `service_fn` runs:

1. **CL+TE / TE+CL framing normalization:** `hyper` `1.12.0` strips `Content-Length` whenever `Transfer-Encoding` is present prior to invoking `service_fn`, causing `malformed-HTTP-CL-TE`, `malformed-HTTP-TE-CL`, `strict-ingress-CL-TE-pipelined`, and `strict-ingress-TE-CL-pipelined` to reach `proxy()` without both conflicting headers visible.
2. **Request-target `#fragment` tolerance:** `hyper` `1.12.0` permits `#fragment` in HTTP/1.1 request targets (e.g., `GET /path#fragment HTTP/1.1`), causing `strict-ingress-target-fragment` to bypass `valid_request()`.

Meanwhile, Envoy (`73/75`) and Pingora (`67/75`) lacked supported maintained pre-normalization rejection hooks in their evaluated releases without a custom parser or dual-proxy fork.

## 2. Decision

Select **Hyper (`1.12.0`) + Tokio (`1.54.1`) + rustls (`0.23.46`) + `StrictHttp1Io` (backed by maintained `httparse 1.10.1`)** as the accepted Module 01 ingress architecture.

`httparse = "=1.10.1"` is already present in `spikes/hyper/Cargo.lock` as a transitive dependency of `hyper`, adding zero new crates and zero new security advisories.

### `StrictHttp1Io<S>` Design (`spikes/hyper/src/strict_h1.rs`)

`StrictHttp1Io<S>` wraps the decrypted `tokio_rustls::TlsStream` immediately below `hyper::server::conn::http1::Builder` (`spikes/hyper/src/main.rs::run`) and enforces strict RFC 9112 wire boundaries before any byte enters `hyper` or an origin:

- **`ReadingHead`:** Always drains `approved_out` first and parses any already-buffered pipelined request in `read_buf` before polling `inner`. Uses `httparse::Request::parse` with `MAX_HEADER_BYTES = 32768` and `MAX_HEADERS = 64` (rejecting obs-fold, bare LF, raw space/tab/control/NUL in request targets, invalid header names, whitespace before colon, >64 headers, bad HTTP versions). Additionally enforces:
  - `!path.as_bytes().contains(&b'#')` (blocks `strict-ingress-target-fragment`).
  - Zero coexistence of `Content-Length` and `Transfer-Encoding` (blocks CL+TE, TE+CL, and pipelined variants).
  - Single valid `Transfer-Encoding: chunked` only (blocks `cow`, `chunked, chunked`, `chunked, gzip`, and repeated TE fields).
  - Single numeric ASCII-digit `Content-Length` (blocks `+0`, `-1`, `1, 2`, and duplicate `Content-Length`), while leaving single-header semantic checks (`421 Misdirected Request`, `413 Payload Too Large`, `400 Bad Request`) to `main.rs::proxy`.
  - At most one `Host` header.
- **Streaming `FixedBody` & `ChunkedBody`:** Streams fixed-length bodies and chunked data directly without buffering full bodies so upload streaming and client cancellation remain immediate. Validates chunk size lines via `httparse::parse_chunk_size` (`MAX_CHUNK_LINE = 8192`), exact `\r\n` chunk terminators, and line-by-line non-folded trailer syntax.
- **Upgrade Boundary (`AwaitingUpgradeResponse`):** Holds any preread/pipelined post-head bytes in `read_buf` while returning `Poll::Pending` on `poll_read` until `poll_write` observes the upstream status line prefix (`is_write_vectored() == false`). Transitions to `Passthrough` on `HTTP/1.x 101` (waking `read_waker`) or `Closed` (EOF, dropping preread bytes) on non-`101` responses such as `200 OK`.
- **Fail-Closed Rejection (`WritingReject` / `Closed`):** On request #1 (`requests_forwarded == 0`), writes `HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`, flushes, shuts down, and returns clean EOF to `hyper` with 0 origin bytes/dispatches. On malformed pipelined/keep-alive request #2+ (`requests_forwarded > 0`), closes read input cleanly without corrupting earlier in-flight responses.

## 3. Verification Evidence (Unchanged 75-Case Corpus & Benchmark)

Executed against the unmodified `spikes/edge-comparison/run.mjs` and `spikes/edge-comparison/evaluate.mjs` harness with `AEGIS_CANDIDATE_NAME=hyper-strict-h1` (`PINGORA_SPIKE_PROFILE=release`):

- **Strict-Ingress Corpus Result (`evidence/module01-go/hyper-strict-h1-evaluate.json`):**
  - `candidate`: `"hyper-strict-h1"`
  - `mandatory_tests`: `75`
  - `passed`: `75`
  - `failed`: `[]`
  - `unsafe_or_unproven_rejections`: `[]`
  - `protocol_proof_pass`: `true`
- **Bounded Reference Benchmark (`bounded-reference-benchmark`, release profile):**
  - `hyper-strict-h1`: `5080` requests in `5.048s` (`1006.24 req/s`), `p50=0.838ms`, `p95=42.968ms`, `p99=52.372ms`, `errors=0`, `timeouts=0`, `cpu_percent_of_one_core=29.12%`, `peak_rss_bytes=12398592`, `pids_sampled=1`
  - Reference `nginx/1.30.6` (`nginx@sha256:583b7f2fce1cdb8da5ad5c39ebd3c33b98b87d493190e548bdee1fa8c619c311`): `14784` requests in `5.001s` (`2955.96 req/s`), `p50=2.193ms`, `p95=4.159ms`, `p99=19.754ms`, `errors=0`, `timeouts=0`, `cpu_percent_of_one_core=46.79%`, `peak_rss_bytes=20180992`, `pids_sampled=3`
- **Artifact SHA256 Checksums (`evidence/module01-go/SHA256SUMS`):**
  - `spikes/hyper/target/release/aegisgate-hyper-feasibility`: `665b6189da58453a5899fb648e8d6ffac68862bd0add52a8bbaaa855194ab729`
  - `spikes/edge-comparison/manifest.json`: `8dd056bb69f53e0a41bf6445c7054f2345ce969d3c22784a7567268e0733f141`
  - `spikes/edge-comparison/supplemental.mjs`: `606047f95e3fca51c0a94a7b6b31594dcf5248a42053c4be110b901428a13ecf`
  - `spikes/pingora/lab.mjs`: `9ba636fe61aab1c4a9e47fe7f64eee5ac9a4826173fc2acab9599627451d6b5d`
  - `evidence/module01-go/hyper-strict-h1-results.json`: `433d85ef34650c8138e9d4692ad3b750d19f479ad201913eebad921509c84d66`
  - `evidence/module01-go/hyper-strict-h1-evaluate.json`: `2b538bde9db6eec55e44cafd91d11d9f1a8a78f595785389cda5f23173de8bd5`

## 4. Consequences & Unlocked Scope

- **Module 01 Status:** **GO / PASS** (`75/75` unchanged strict-ingress corpus with zero unsafe rejections, zero origin dispatches/bytes/parse errors on malformed inputs, and verified H2/WebSocket/gRPC/TLS/rotation/benchmark behavior).
- **Dependent Modules:** Modules `04–12` are **UNLOCKED** for data-plane production implementation (`apps/edge`) built on Hyper + Tokio + rustls + `StrictHttp1Io` (`httparse`).
- **Constraints Retained:** No custom TLS or HTTP framing parser is introduced in production; `httparse = "=1.10.1"` is a maintained ecosystem crate already locked in `spikes/hyper/Cargo.lock`. Upstream TLS verification, tenant isolation, signed config snapshot verification, and zero-trust header sanitization remain mandatory in production modules.

