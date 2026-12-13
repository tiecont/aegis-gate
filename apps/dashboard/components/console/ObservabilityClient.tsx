"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  EdgeNodeHeartbeat,
  UsageSummary,
} from "../../lib/control-api.mjs";
import { useConsole } from "./ConsoleContext";
import { CopyButton } from "./CopyButton";
import {
  FleetHealthRing,
  StatusBreakdownBar,
  TrafficTrendChart,
} from "./TelemetryCharts";
import { bffGet, formatTimestamp } from "./console-client";

export function ObservabilityClient() {
  const { configured, authenticated, activeProjectId } = useConsole();
  const [nodes, setNodes] = useState<EdgeNodeHeartbeat[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!configured || !authenticated || !activeProjectId) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const [nodesRes, usageRes] = await Promise.all([
        bffGet<{ data: EdgeNodeHeartbeat[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=nodes`,
        ),
        bffGet<{ data: UsageSummary }>(
          `/api/console/projects/${activeProjectId}/resources?kind=usage`,
        ),
      ]);
      setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
      setUsage(usageRes.data ?? null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load telemetry",
      );
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, authenticated, configured]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const nodeDriftedCount = useMemo(
    () =>
      nodes.filter((n) => n.drifted === true || n.status === "drifted").length,
    [nodes],
  );
  const nodeLkgCount = useMemo(
    () => nodes.filter((n) => n.lkg_active === true).length,
    [nodes],
  );

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter(
      (n) =>
        n.node_id.toLowerCase().includes(q) ||
        (n.region ?? "local").toLowerCase().includes(q) ||
        (n.drifted ? "drifted" : "in sync").includes(q) ||
        (n.healthy ? "healthy" : "unhealthy").includes(q),
    );
  }, [nodes, searchQuery]);

  const filteredEntries = useMemo(() => {
    const entries = usage?.entries ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        (e.route_id ?? "").toLowerCase().includes(q) ||
        (e.event_id ?? "").toLowerCase().includes(q) ||
        (e.period ?? "").toLowerCase().includes(q) ||
        e.reconciliation_state.toLowerCase().includes(q),
    );
  }, [usage, searchQuery]);

  const totalRequests = usage?.total_requests ?? usage?.request_count ?? 0;

  return (
    <div className="console-stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">DATA PLANE TELEMETRY &amp; BILLING LEDGER</p>
          <h1>Edge Nodes &amp; Usage Metering</h1>
        </div>
        {configured && authenticated ? (
          <div className="page-header-actions">
            <input
              type="search"
              className="filter-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter node ID, region, route…"
              aria-label="Filter edge nodes and usage ledger"
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadData()}
              disabled={isLoading}
            >
              {isLoading ? "Syncing..." : "Refresh Telemetry"}
            </button>
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <div className="notice-banner notice-error" role="status">
          {errorMessage}
        </div>
      ) : null}

      {configured && authenticated && activeProjectId ? (
        <>
          <section
            className="telemetry-overview-grid"
            aria-label="Fleet and traffic visualizations"
          >
            <div className="panel telemetry-span-wide">
              <TrafficTrendChart
                usage={usage}
                title="Edge Usage Buckets & Error Distribution"
              />
            </div>

            <div className="telemetry-side-stack">
              <div className="panel">
                <FleetHealthRing
                  nodeTotalCount={nodes.length}
                  nodeDriftedCount={nodeDriftedCount}
                  nodeLkgCount={nodeLkgCount}
                />
              </div>
              <div className="panel">
                <StatusBreakdownBar usage={usage} />
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>Edge Node Heartbeats &amp; Config Drift</h2>
              <span className="status-badge badge-neutral">
                {filteredNodes.length} / {nodes.length}
              </span>
            </div>
            {filteredNodes.length === 0 ? (
              <p className="empty-state">
                {nodes.length === 0
                  ? "No edge node heartbeats reported."
                  : "No edge nodes match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Node ID</th>
                      <th>Region</th>
                      <th>Applied Gen</th>
                      <th>Target Gen</th>
                      <th>Drift</th>
                      <th>LKG Fallback</th>
                      <th>Health</th>
                      <th>Heartbeat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredNodes.map((node) => (
                      <tr key={node.node_id}>
                        <td className="mono">
                          <span className="cell-with-copy">
                            <span>{node.node_id}</span>
                            <CopyButton
                              value={node.node_id}
                              label=""
                              ariaLabel={`Copy node ID ${node.node_id}`}
                            />
                          </span>
                        </td>
                        <td className="mono">{node.region ?? "local"}</td>
                        <td className="mono">gen-{node.applied_generation}</td>
                        <td className="mono">gen-{node.target_generation}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              node.drifted ? "badge-warn" : "badge-ok"
                            }`}
                          >
                            {node.drifted ? "Drifted" : "In Sync"}
                          </span>
                        </td>
                        <td>
                          {node.lkg_active ? (
                            <span className="status-badge badge-danger">
                              LKG Active
                            </span>
                          ) : (
                            <span className="status-badge badge-ok">
                              Normal
                            </span>
                          )}
                        </td>
                        <td>
                          <span
                            className={`status-badge ${
                              node.healthy ? "badge-ok" : "badge-danger"
                            }`}
                          >
                            {node.healthy ? "Healthy" : "Unhealthy"}
                          </span>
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
              <h2>Usage Metering Ledger Summary</h2>
            </div>

            {usage ? (
              <div className="kpi-grid">
                <article className="kpi-card">
                  <span className="kpi-label">Total Requests</span>
                  <strong className="kpi-value mono">
                    {totalRequests.toLocaleString()}
                  </strong>
                </article>
                <article className="kpi-card">
                  <span className="kpi-label">Billed Units</span>
                  <strong className="kpi-value mono">
                    {usage.billed_units.toLocaleString()}
                  </strong>
                </article>
                <article className="kpi-card">
                  <span className="kpi-label">Reconciliation State</span>
                  <strong className="kpi-value">
                    {usage.reconciliation_state}
                  </strong>
                </article>
              </div>
            ) : (
              <p className="empty-state">No usage summary available.</p>
            )}

            {filteredEntries.length > 0 ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Event / Route</th>
                      <th>Period</th>
                      <th>Requests</th>
                      <th>Billed Units</th>
                      <th>Reconciliation</th>
                      <th>Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntries.map((entry, idx) => {
                      const targetId =
                        entry.route_id ?? entry.event_id ?? "project";
                      return (
                        <tr key={entry.event_id ?? entry.route_id ?? idx}>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{targetId}</span>
                              <CopyButton value={targetId} label="" />
                            </span>
                          </td>
                          <td className="mono">
                            {entry.period ?? entry.window_start ?? "current"}
                          </td>
                          <td className="mono">
                            {entry.request_count.toLocaleString()}
                          </td>
                          <td className="mono">
                            {entry.billed_units.toLocaleString()}
                          </td>
                          <td>
                            <span
                              className={`status-badge ${
                                entry.reconciliation_state === "reconciled"
                                  ? "badge-ok"
                                  : "badge-warn"
                              }`}
                            >
                              {entry.reconciliation_state}
                            </span>
                          </td>
                          <td className="mono">
                            {formatTimestamp(entry.updated_at)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
