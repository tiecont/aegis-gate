"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useConsole } from "./ConsoleContext";

const NAV_ITEMS = [
  { href: "/console", label: "Overview", code: "01" },
  { href: "/console/domains", label: "Domains & TLS", code: "02" },
  { href: "/console/routes", label: "Origins & Routes", code: "03" },
  { href: "/console/policies", label: "Policies & Keys", code: "04" },
  { href: "/console/releases", label: "Signed Releases", code: "05" },
  { href: "/console/observability", label: "Edge & Usage", code: "06" },
];

export function ConsoleShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
    configured,
    authenticated,
    overview,
    activeProjectId,
    errorCode,
    isRefreshing,
    selectProject,
    refreshOverview,
  } = useConsole();

  const statusBadge = !configured
    ? { label: "Not configured", tone: "badge-warn" }
    : !authenticated
      ? { label: "Session required", tone: "badge-warn" }
      : errorCode
        ? { label: "Degraded", tone: "badge-danger" }
        : { label: "Control API connected", tone: "badge-ok" };

  return (
    <div className="console-frame">
      <aside className="console-sidebar" aria-label="Console navigation">
        <div className="console-brand">
          <span className="mark" aria-hidden="true">
            A
          </span>
          <div>
            <strong>AegisGate</strong>
            <span className="console-subtitle">Operator Console</span>
          </div>
        </div>

        <nav className="console-nav">
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.href === "/console"
                ? pathname === "/console"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={
                  isActive ? "console-nav-link is-active" : "console-nav-link"
                }
              >
                <span className="nav-code">{item.code}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="console-sidebar-footer">
          <Link href="/" className="console-nav-link">
            <span className="nav-code">00</span>
            <span>Workspace Status</span>
          </Link>
        </div>
      </aside>

      <div className="console-workspace">
        <header className="console-topbar">
          <div className="topbar-left">
            <span className={`status-badge ${statusBadge.tone}`}>
              {statusBadge.label}
            </span>
            {overview?.principal ? (
              <span className="principal-pill" title="Authenticated Principal">
                {overview.principal.subject}
              </span>
            ) : null}
          </div>

          <div className="topbar-controls">
            {configured && authenticated && overview?.projects?.length ? (
              <label className="project-selector">
                <span>Project</span>
                <select
                  value={activeProjectId ?? ""}
                  onChange={(e) => {
                    if (e.target.value) {
                      void selectProject(e.target.value);
                    }
                  }}
                  disabled={isRefreshing}
                >
                  {overview.projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name} ({project.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {configured && authenticated ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void refreshOverview()}
                disabled={isRefreshing}
              >
                {isRefreshing ? "Syncing..." : "Refresh"}
              </button>
            ) : null}
          </div>
        </header>

        <main className="console-main">
          {!configured ? (
            <section
              className="notice-banner notice-offline"
              aria-label="Control API offline notice"
            >
              <h2>Control Plane Offline — Not Configured</h2>
              <p>
                <code>AEGIS_CONTROL_API_URL</code> is unset or invalid. Tenant
                management, signed config publication, and data-plane telemetry
                remain fail-closed until a valid HTTPS or explicit loopback
                Control API endpoint is configured.
              </p>
            </section>
          ) : !authenticated ? (
            <section
              className="notice-banner notice-auth"
              aria-label="Authentication required notice"
            >
              <h2>Operator Session Required</h2>
              <p>
                No active <code>__Host-aegis-session</code> cookie was detected.
                Complete OIDC authentication against the Control Plane before
                viewing or mutating tenant resources.
              </p>
            </section>
          ) : errorCode ? (
            <section
              className="notice-banner notice-error"
              aria-label="Control API error notice"
            >
              <h2>Control Plane Communication Error</h2>
              <p>
                Upstream request could not be completed safely (code:{" "}
                <code>{errorCode}</code>). Check Control API health and session
                validity.
              </p>
            </section>
          ) : null}

          {children}
        </main>
      </div>
    </div>
  );
}
