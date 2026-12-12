"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  DomainClaim,
  OriginPool,
  PolicyItem,
  RouteItem,
} from "../../lib/control-api.mjs";
import { useConsole } from "./ConsoleContext";
import { bffGet, bffPost } from "./console-client";

export function RoutesClient() {
  const { configured, authenticated, activeProjectId } = useConsole();
  const [pools, setPools] = useState<OriginPool[]>([]);
  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [domains, setDomains] = useState<DomainClaim[]>([]);
  const [policies, setPolicies] = useState<PolicyItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [poolName, setPoolName] = useState("");
  const [endpointPoolId, setEndpointPoolId] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");

  const [routeDomainId, setRouteDomainId] = useState("");
  const [routePoolId, setRoutePoolId] = useState("");
  const [routePolicyId, setRoutePolicyId] = useState("");
  const [routePath, setRoutePath] = useState("/v1/");
  const [routeMethods, setRouteMethods] = useState("GET,POST");

  const loadData = useCallback(async () => {
    if (!configured || !authenticated || !activeProjectId) return;
    setIsLoading(true);
    try {
      const [poolsRes, routesRes, domainsRes, policiesRes] = await Promise.all([
        bffGet<{ data: OriginPool[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=origin-pools`,
        ),
        bffGet<{ data: RouteItem[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=routes`,
        ),
        bffGet<{ data: DomainClaim[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=domains`,
        ),
        bffGet<{ data: PolicyItem[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=policies`,
        ),
      ]);
      const nextPools = Array.isArray(poolsRes.data) ? poolsRes.data : [];
      const nextDomains = Array.isArray(domainsRes.data) ? domainsRes.data : [];
      const nextPolicies = Array.isArray(policiesRes.data)
        ? policiesRes.data
        : [];
      setPools(nextPools);
      setRoutes(Array.isArray(routesRes.data) ? routesRes.data : []);
      setDomains(nextDomains);
      setPolicies(nextPolicies);

      if (nextPools.length > 0 && !endpointPoolId) {
        setEndpointPoolId(nextPools[0].id);
        setRoutePoolId(nextPools[0].id);
      }
      if (nextDomains.length > 0 && !routeDomainId) {
        setRouteDomainId(nextDomains[0].id);
      }
      if (nextPolicies.length > 0 && !routePolicyId) {
        setRoutePolicyId(nextPolicies[0].id);
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to load routing configuration",
      });
    } finally {
      setIsLoading(false);
    }
  }, [
    activeProjectId,
    authenticated,
    configured,
    endpointPoolId,
    routeDomainId,
    routePolicyId,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreatePool(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId || !poolName.trim()) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "origin-pool.create",
        name: poolName.trim(),
      });
      setPoolName("");
      setFeedback({ tone: "ok", text: "Origin pool draft created." });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error ? err.message : "Failed to create origin pool",
      });
    }
  }

  async function handleAddEndpoint(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId || !endpointPoolId || !endpointUrl.trim()) return;
    const pool = pools.find((p) => p.id === endpointPoolId);
    const expectedGeneration = pool?.generation ?? 1;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "origin-pool.endpoint.create",
        poolId: endpointPoolId,
        url: endpointUrl.trim(),
        expectedGeneration,
      });
      setEndpointUrl("");
      setFeedback({ tone: "ok", text: "Origin endpoint added to pool." });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to add endpoint",
      });
    }
  }

  async function handleApprovePool(pool: OriginPool) {
    if (!activeProjectId) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "origin-pool.approve",
        poolId: pool.id,
        expectedGeneration: pool.generation,
      });
      setFeedback({
        tone: "ok",
        text: `Origin pool "${pool.name}" approved at gen-${pool.generation}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Pool approval failed",
      });
    }
  }

  async function handleCreateRoute(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId) return;
    const methods = routeMethods
      .split(",")
      .map((m) => m.trim().toUpperCase())
      .filter(Boolean);
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "route.create",
        domainId: routeDomainId,
        originPoolId: routePoolId,
        policyId: routePolicyId,
        path: routePath.trim(),
        methods,
      });
      setFeedback({ tone: "ok", text: "Route draft created." });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Route creation failed",
      });
    }
  }

  async function handleRouteAction(
    route: RouteItem,
    action: "route.approve" | "route.retire",
  ) {
    if (!activeProjectId) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action,
        routeId: route.id,
        expectedGeneration: route.generation,
      });
      setFeedback({
        tone: "ok",
        text:
          action === "route.approve"
            ? `Route ${route.id.slice(0, 8)} approved.`
            : `Route ${route.id.slice(0, 8)} retired.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Route action failed",
      });
    }
  }

  return (
    <div className="console-stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">UPSTREAM TOPOLOGY</p>
          <h1>Origin Pools, Endpoints &amp; Routes</h1>
        </div>
        {configured && authenticated ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void loadData()}
            disabled={isLoading}
          >
            {isLoading ? "Loading..." : "Reload"}
          </button>
        ) : null}
      </div>

      {feedback ? (
        <div
          className={`notice-banner ${
            feedback.tone === "ok" ? "notice-ok" : "notice-error"
          }`}
          role="status"
        >
          {feedback.text}
        </div>
      ) : null}

      {configured && authenticated && activeProjectId ? (
        <>
          <section className="panel">
            <div className="panel-header">
              <h2>Origin Pools &amp; Verified HTTPS Endpoints</h2>
            </div>

            <div className="split-forms">
              <form className="inline-form" onSubmit={handleCreatePool}>
                <label>
                  <span>New Origin Pool Name</span>
                  <input
                    type="text"
                    value={poolName}
                    onChange={(e) => setPoolName(e.target.value)}
                    placeholder="primary-api-pool"
                    required
                  />
                </label>
                <button type="submit" className="btn btn-primary">
                  Create Pool
                </button>
              </form>

              <form className="inline-form" onSubmit={handleAddEndpoint}>
                <label>
                  <span>Pool</span>
                  <select
                    value={endpointPoolId}
                    onChange={(e) => setEndpointPoolId(e.target.value)}
                    required
                  >
                    <option value="">Select pool...</option>
                    {pools.map((pool) => (
                      <option key={pool.id} value={pool.id}>
                        {pool.name} (gen-{pool.generation})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Origin HTTPS URL</span>
                  <input
                    type="url"
                    value={endpointUrl}
                    onChange={(e) => setEndpointUrl(e.target.value)}
                    placeholder="https://origin.customer.example"
                    required
                  />
                </label>
                <button type="submit" className="btn btn-secondary">
                  Add Endpoint
                </button>
              </form>
            </div>

            {pools.length === 0 ? (
              <p className="empty-state">No origin pools configured yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Pool ID</th>
                      <th>State</th>
                      <th>Endpoints</th>
                      <th>Gen</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pools.map((pool) => (
                      <tr key={pool.id}>
                        <td>{pool.name}</td>
                        <td className="mono">{pool.id}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              pool.state === "active"
                                ? "badge-ok"
                                : "badge-warn"
                            }`}
                          >
                            {pool.state}
                          </span>
                        </td>
                        <td className="mono">
                          {pool.endpoints?.length
                            ? pool.endpoints.map((ep) => ep.url).join(", ")
                            : "—"}
                        </td>
                        <td className="mono">gen-{pool.generation}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void handleApprovePool(pool)}
                          >
                            Approve
                          </button>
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
              <h2>Ingress Routes</h2>
            </div>

            <form className="grid-form" onSubmit={handleCreateRoute}>
              <label>
                <span>Domain</span>
                <select
                  value={routeDomainId}
                  onChange={(e) => setRouteDomainId(e.target.value)}
                  required
                >
                  <option value="">Select domain...</option>
                  {domains.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.hostname}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Origin Pool</span>
                <select
                  value={routePoolId}
                  onChange={(e) => setRoutePoolId(e.target.value)}
                  required
                >
                  <option value="">Select pool...</option>
                  {pools.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Auth Policy</span>
                <select
                  value={routePolicyId}
                  onChange={(e) => setRoutePolicyId(e.target.value)}
                  required
                >
                  <option value="">Select policy...</option>
                  {policies.map((pol) => (
                    <option key={pol.id} value={pol.id}>
                      {pol.name ?? pol.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Path</span>
                <input
                  type="text"
                  value={routePath}
                  onChange={(e) => setRoutePath(e.target.value)}
                  placeholder="/v1/orders"
                  required
                />
              </label>
              <label>
                <span>Methods (comma-separated)</span>
                <input
                  type="text"
                  value={routeMethods}
                  onChange={(e) => setRouteMethods(e.target.value)}
                  placeholder="GET,POST"
                  required
                />
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary">
                  Create Route Draft
                </button>
              </div>
            </form>

            {routes.length === 0 ? (
              <p className="empty-state">No routes configured yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Path</th>
                      <th>Methods</th>
                      <th>Route ID</th>
                      <th>State</th>
                      <th>Gen</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routes.map((route) => {
                      const path = route.spec?.path ?? route.path ?? "/";
                      const methods =
                        route.spec?.methods ?? route.methods ?? [];
                      return (
                        <tr key={route.id}>
                          <td className="mono">{path}</td>
                          <td className="mono">{methods.join(", ")}</td>
                          <td className="mono">{route.id.slice(0, 8)}</td>
                          <td>
                            <span
                              className={`status-badge ${
                                route.state === "approved" ||
                                route.state === "active"
                                  ? "badge-ok"
                                  : "badge-warn"
                              }`}
                            >
                              {route.state ?? "draft"}
                            </span>
                          </td>
                          <td className="mono">gen-{route.generation}</td>
                          <td className="action-cell">
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() =>
                                void handleRouteAction(route, "route.approve")
                              }
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger"
                              onClick={() =>
                                void handleRouteAction(route, "route.retire")
                              }
                            >
                              Retire
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
