"use client";

import Link from "next/link";
import { useConsole } from "./ConsoleContext";
import { formatTimestamp } from "./console-client";

export function OverviewClient() {
  const { configured, authenticated, overview } = useConsole();
  const summary = overview?.summary;

  return (
    <div className="console-stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">CONTROL PLANE OVERVIEW</p>
          <h1>Operational Summary</h1>
        </div>
      </div>

      <div className="kpi-grid" aria-label="Control plane KPIs">
        <article className="kpi-card">
          <span className="kpi-label">Control API Connectivity</span>
          <strong className="kpi-value">
            {!configured
              ? "Not configured"
              : !authenticated
                ? "Unauthenticated"
                : "Connected"}
          </strong>
          <span className="kpi-meta">
            {configured
              ? `${overview?.organizations.length ?? 0} org(s), ${overview?.projects.length ?? 0} project(s)`
              : "Fail-closed offline mode"}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Active Signed Generation</span>
          <strong className="kpi-value mono">
            {summary ? `gen-${summary.activeGeneration}` : "—"}
          </strong>
          <span className="kpi-meta mono">
            {summary?.activeDigest
              ? `${summary.activeDigest.slice(0, 16)}…`
              : "No active digest"}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Edge Node Sync / Drift</span>
          <strong className="kpi-value">
            {summary
              ? `${summary.nodeTotalCount - summary.nodeDriftedCount}/${summary.nodeTotalCount} synced`
              : "—"}
          </strong>
          <span className="kpi-meta">
            {summary
              ? `${summary.nodeDriftedCount} drifted · ${summary.nodeLkgCount} LKG`
              : "Telemetry unavailable"}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Expiring TLS Certificates</span>
          <strong
            className={
              summary && summary.expiringCertCount > 0
                ? "kpi-value text-warn"
                : "kpi-value"
            }
          >
            {summary ? summary.expiringCertCount : "—"}
          </strong>
          <span className="kpi-meta">
            {summary
              ? `${summary.certificateCount} total certificates`
              : "No active project"}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Usage Overview</span>
          <strong className="kpi-value mono">
            {summary ? summary.billedUnits.toLocaleString() : "—"}
          </strong>
          <span className="kpi-meta">
            {summary
              ? `${summary.totalRequests.toLocaleString()} requests (${summary.reconciliationState})`
              : "Ledger unavailable"}
          </span>
        </article>
      </div>

      {configured && authenticated && overview ? (
        <div className="panel-grid">
          <section className="panel">
            <div className="panel-header">
              <h2>Edge Fleet Heartbeats</h2>
              <Link href="/console/observability" className="panel-link">
                View telemetry →
              </Link>
            </div>
            {overview.nodes.length === 0 ? (
              <p className="empty-state">
                No edge node heartbeats reported for the selected project.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Node</th>
                      <th>Applied / Target</th>
                      <th>Status</th>
                      <th>Last Heartbeat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.nodes.map((node) => (
                      <tr key={node.node_id}>
                        <td className="mono">{node.node_id}</td>
                        <td className="mono">
                          gen-{node.applied_generation} / gen-
                          {node.target_generation}
                        </td>
                        <td>
                          {node.drifted ? (
                            <span className="status-badge badge-warn">
                              Drifted
                            </span>
                          ) : (
                            <span className="status-badge badge-ok">
                              In Sync
                            </span>
                          )}{" "}
                          {node.lkg_active ? (
                            <span className="status-badge badge-danger">
                              LKG
                            </span>
                          ) : null}
                        </td>
                        <td className="mono">
                          {formatTimestamp(node.last_heartbeat_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>Domains &amp; Certificates</h2>
              <Link href="/console/domains" className="panel-link">
                Manage TLS →
              </Link>
            </div>
            {overview.domains.length === 0 ? (
              <p className="empty-state">
                No verified domains registered in this project yet.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Hostname</th>
                      <th>State</th>
                      <th>Generation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.domains.map((domain) => (
                      <tr key={domain.id}>
                        <td className="mono">{domain.hostname}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              domain.state === "active" ||
                              domain.state === "verified"
                                ? "badge-ok"
                                : "badge-warn"
                            }`}
                          >
                            {domain.state}
                          </span>
                        </td>
                        <td className="mono">gen-{domain.generation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
