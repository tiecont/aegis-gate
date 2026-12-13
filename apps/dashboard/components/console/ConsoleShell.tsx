"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useConsole } from "./ConsoleContext";

const NAV_ITEMS = [
  { href: "/console", label: "Overview", code: "01" },
  { href: "/console/domains", label: "Domains & TLS", code: "02" },
  { href: "/console/routes", label: "Origins & Routes", code: "03" },
  { href: "/console/policies", label: "Policies & Keys", code: "04" },
  { href: "/console/releases", label: "Signed Releases", code: "05" },
  { href: "/console/observability", label: "Edge & Usage", code: "06" },
];

const THEME_STORAGE_KEY = "aegis-console-theme";

export function ConsoleShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      const nextTheme = saved === "light" ? "light" : "dark";
      document.documentElement.dataset.theme = nextTheme;
      if (nextTheme === "light") {
        setTheme("light");
      }
    } catch {
      document.documentElement.dataset.theme = "dark";
    }
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mediaQuery = window.matchMedia("(min-width: 901px)");
    const handleBreakpoint = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setMobileNavOpen(false);
      }
    };
    if (mediaQuery.matches) {
      setMobileNavOpen(false);
    }
    mediaQuery.addEventListener("change", handleBreakpoint);
    return () => mediaQuery.removeEventListener("change", handleBreakpoint);
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileNavOpen]);

  function toggleTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }

  const statusBadge = !configured
    ? { label: "Not configured", tone: "badge-warn" }
    : !authenticated
      ? { label: "Session required", tone: "badge-warn" }
      : errorCode
        ? { label: "Degraded", tone: "badge-danger" }
        : { label: "Control API connected", tone: "badge-ok" };

  return (
    <div className="console-frame">
      {mobileNavOpen ? (
        <div
          className="console-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      <aside
        id="console-sidebar-nav"
        className={
          mobileNavOpen ? "console-sidebar is-drawer-open" : "console-sidebar"
        }
        aria-label="Console navigation"
      >
        <div className="console-brand-row">
          <div className="console-brand">
            <span className="shield-mark shield-mark-sm" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 2.5L4 5.8V11.6C4 16.7 7.4 21.3 12 22.8C16.6 21.3 20 16.7 20 11.6V5.8L12 2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />
                <path
                  d="M9 12.2L11.1 14.3L15.4 9.8"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div>
              <strong>AegisGate</strong>
              <span className="console-subtitle">Control Plane · v2.0</span>
            </div>
          </div>

          <button
            type="button"
            className="mobile-drawer-close"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
          >
            ✕
          </button>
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
                onClick={() => setMobileNavOpen(false)}
              >
                <span className="nav-code">{item.code}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="console-sidebar-footer">
          <Link
            href="/"
            className="console-nav-link"
            onClick={() => setMobileNavOpen(false)}
          >
            <span className="nav-code">00</span>
            <span>Gateway Portal</span>
          </Link>
        </div>
      </aside>

      <div className="console-workspace">
        <header className="console-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-expanded={mobileNavOpen}
              aria-controls="console-sidebar-nav"
              aria-label="Toggle navigation drawer"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2 4H14M2 8H14M2 12H14"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
              <span>Menu</span>
            </button>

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

            <button
              type="button"
              className="btn btn-secondary theme-toggle-btn"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Theme: ${theme === "dark" ? "Obsidian Dark" : "Light Paper"}`}
            >
              <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
              <span>{theme === "dark" ? "Paper" : "Obsidian"}</span>
            </button>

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
