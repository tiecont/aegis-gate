import Link from "next/link";
import { foundation } from "../lib/foundation.mjs";

const CAPABILITIES = [
  {
    code: "01",
    title: "75/75 Strict-Ingress HTTP/1.1",
    metric: "0 smuggling bypasses",
    description:
      "Hyper 1.12 + StrictHttp1Io framing rejects CL+TE ambiguity, fragment targets, and SNI/Host mismatches before dispatch.",
  },
  {
    code: "02",
    title: "Ed25519 Signed Hot-Reload",
    metric: "529 req/s · 0 dropped",
    description:
      "RFC 8785 canonical config snapshots verified against TrustBundle keys with encrypted Last-Known-Good rollback preservation.",
  },
  {
    code: "03",
    title: "Fail-Closed Auth & Rate Limits",
    metric: "Constant-time verify",
    description:
      "JWT/JWKS and SHA-256 API key validation paired with token-bucket quotas and explicit closed or local-fallback modes.",
  },
  {
    code: "04",
    title: "SSRF-Hardened Upstream Dialer",
    metric: "Dial-time IP guard",
    description:
      "SsrfSafeResolver blocks loopback, RFC1918, and link-local metadata egress right at socket connection time.",
  },
];

export default function Home() {
  return (
    <div className="portal-canvas">
      <div className="portal-grid-bg" aria-hidden="true" />
      <main className="portal-shell">
        <header className="portal-header">
          <div className="portal-brand">
            <span className="shield-mark" aria-hidden="true">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M12 2.5L4 5.8V11.6C4 16.7 7.4 21.3 12 22.8C16.6 21.3 20 16.7 20 11.6V5.8L12 2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />
                <path
                  d="M9 12.2L11.1 14.3L15.4 9.8"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div className="portal-brand-text">
              <strong>AegisGate</strong>
              <span className="portal-version-badge mono">v2.0.0</span>
            </div>
          </div>

          <nav className="portal-header-actions" aria-label="Primary actions">
            <span className="portal-env-pill mono">FAIL-CLOSED GATEWAY</span>
            <Link href="/console" className="portal-cta">
              Open Operator Console →
            </Link>
          </nav>
        </header>

        <section className="portal-hero">
          <div className="portal-hero-copy">
            <p className="portal-eyebrow mono">
              ENTERPRISE EDGE GATEWAY PORTAL
            </p>
            <h1>Zero-Drop Rust Edge Gateway &amp; Signed Control Plane.</h1>
            <p className="portal-description">
              Multi-tenant TLS termination, strict HTTP/1.1 ingress enforcement,
              cryptographically signed configuration distribution, and
              deduplicated edge telemetry built to fail closed by default.
            </p>
            <div className="portal-hero-cta-row">
              <Link href="/console" className="portal-cta portal-cta-lg">
                Open Operator Console →
              </Link>
              <span className="portal-hero-note mono">
                Ed25519 · RFC 8785 JCS · Rust + Go Control Plane
              </span>
            </div>
          </div>

          <div
            className="portal-topology-card"
            aria-label="Gateway architecture flow"
          >
            <div className="topology-card-bar">
              <span className="mono">ARCHITECTURE TOPOLOGY</span>
              <span className="status-badge badge-ok">VERIFIED</span>
            </div>
            <svg
              viewBox="0 0 420 190"
              className="topology-svg"
              role="img"
              aria-label="Client TLS to Edge Gateway to Signed Control Plane and Origin Dialer"
            >
              <line
                x1="88"
                y1="62"
                x2="152"
                y2="62"
                className="topo-line topo-line-active"
              />
              <line
                x1="268"
                y1="62"
                x2="332"
                y2="62"
                className="topo-line topo-line-active"
              />
              <line
                x1="210"
                y1="96"
                x2="210"
                y2="132"
                className="topo-line topo-line-dashed"
              />

              <rect
                x="14"
                y="34"
                width="76"
                height="56"
                rx="8"
                className="topo-node"
              />
              <text x="52" y="57" textAnchor="middle" className="topo-title">
                Ingress
              </text>
              <text x="52" y="74" textAnchor="middle" className="topo-sub">
                TLS + SNI
              </text>

              <rect
                x="150"
                y="26"
                width="120"
                height="70"
                rx="8"
                className="topo-node topo-node-accent"
              />
              <text x="210" y="52" textAnchor="middle" className="topo-title">
                edge-server
              </text>
              <text x="210" y="69" textAnchor="middle" className="topo-sub">
                StrictHttp1Io
              </text>
              <text x="210" y="84" textAnchor="middle" className="topo-sub">
                Auth + Quotas
              </text>

              <rect
                x="330"
                y="34"
                width="76"
                height="56"
                rx="8"
                className="topo-node"
              />
              <text x="368" y="57" textAnchor="middle" className="topo-title">
                Origin
              </text>
              <text x="368" y="74" textAnchor="middle" className="topo-sub">
                SSRF Guard
              </text>

              <rect
                x="116"
                y="132"
                width="188"
                height="44"
                rx="8"
                className="topo-node"
              />
              <text x="210" y="151" textAnchor="middle" className="topo-title">
                Signed Control Plane
              </text>
              <text x="210" y="166" textAnchor="middle" className="topo-sub">
                Ed25519 Bundle + LKG
              </text>
            </svg>
          </div>
        </section>

        <section
          className="capabilities-grid"
          aria-label="Verified runtime capabilities"
        >
          {CAPABILITIES.map((cap) => (
            <article key={cap.code} className="capability-card">
              <div className="capability-top">
                <span className="capability-code mono">{cap.code}</span>
                <span className="capability-metric mono">{cap.metric}</span>
              </div>
              <h2>{cap.title}</h2>
              <p>{cap.description}</p>
            </article>
          ))}
        </section>

        <section className="posture-panel" aria-label="Runtime posture">
          <div className="posture-header">
            <span className="mono posture-title">RUNTIME POSTURE</span>
            <span className="posture-note">
              Unconfigured control-plane builds expose zero tenant state and
              deny all BFF endpoints.
            </span>
          </div>
          <dl className="posture-strip" aria-label="Workspace status">
            <div className="posture-cell">
              <dt>Implementation phase</dt>
              <dd className="mono">{foundation.phase}</dd>
            </div>
            <div className="posture-cell">
              <dt>Management API</dt>
              <dd className="mono">{foundation.management}</dd>
            </div>
            <div className="posture-cell">
              <dt>Customer traffic</dt>
              <dd className="mono">{foundation.traffic}</dd>
            </div>
            <div className="posture-cell">
              <dt>Release level</dt>
              <dd className="mono">{foundation.release}</dd>
            </div>
          </dl>
        </section>

        <footer className="portal-footer">
          <span>
            No public tenant session is exposed on this entry portal. All
            control-plane operations authenticate via OIDC and CSRF-bound BFF
            routes in{" "}
            <Link href="/console" className="portal-inline-link">
              /console
            </Link>
            .
          </span>
          <span className="mono">AegisGate Enterprise · v2.0.0</span>
        </footer>
      </main>
    </div>
  );
}
