"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import type {
  ApiKeyItem,
  PolicyItem,
  RateLimitPolicy,
} from "../../lib/control-api.mjs";
import { useConsole } from "./ConsoleContext";
import { CopyButton } from "./CopyButton";
import { bffGet, bffPost, formatTimestamp } from "./console-client";

export function PoliciesClient() {
  const { configured, authenticated, activeProjectId } = useConsole();
  const [policies, setPolicies] = useState<PolicyItem[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [rateLimits, setRateLimits] = useState<RateLimitPolicy[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [authRequired, setAuthRequired] = useState(true);
  const [jwtIssuer, setJwtIssuer] = useState("https://idp.customer.example");
  const [jwtAudience, setJwtAudience] = useState("aegisgate-api");

  const [keyName, setKeyName] = useState("");
  const [keyScope, setKeyScope] = useState("edge:invoke");
  const [keyExpiryDays, setKeyExpiryDays] = useState("90");

  const [rlName, setRlName] = useState("");
  const [rlRpm, setRlRpm] = useState("1200");
  const [rlBurst, setRlBurst] = useState("200");
  const [rlFailMode, setRlFailMode] = useState<"fail_closed" | "fail_open">(
    "fail_closed",
  );

  const loadData = useCallback(async () => {
    if (!configured || !authenticated || !activeProjectId) return;
    setIsLoading(true);
    try {
      const [policiesRes, keysRes, limitsRes] = await Promise.all([
        bffGet<{ data: PolicyItem[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=policies`,
        ),
        bffGet<{ data: ApiKeyItem[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=api-keys`,
        ),
        bffGet<{ data: RateLimitPolicy[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=rate-limits`,
        ),
      ]);
      setPolicies(Array.isArray(policiesRes.data) ? policiesRes.data : []);
      setApiKeys(Array.isArray(keysRes.data) ? keysRes.data : []);
      setRateLimits(Array.isArray(limitsRes.data) ? limitsRes.data : []);
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load policies",
      });
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, authenticated, configured]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredApiKeys = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return apiKeys;
    return apiKeys.filter(
      (k) =>
        k.prefix.toLowerCase().includes(q) ||
        (k.name ?? "").toLowerCase().includes(q) ||
        k.scope.toLowerCase().includes(q) ||
        k.id.toLowerCase().includes(q),
    );
  }, [apiKeys, searchQuery]);

  const filteredRateLimits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rateLimits;
    return rateLimits.filter(
      (rl) =>
        rl.name.toLowerCase().includes(q) ||
        rl.fail_mode.toLowerCase().includes(q) ||
        rl.id.toLowerCase().includes(q),
    );
  }, [rateLimits, searchQuery]);

  const filteredPolicies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return policies;
    return policies.filter((pol) => {
      const iss = (pol.spec?.jwt_issuer ?? pol.jwt_issuer ?? "").toLowerCase();
      const aud = (
        pol.spec?.jwt_audience ??
        pol.jwt_audience ??
        ""
      ).toLowerCase();
      return (
        pol.id.toLowerCase().includes(q) ||
        iss.includes(q) ||
        aud.includes(q) ||
        (pol.name ?? "").toLowerCase().includes(q)
      );
    });
  }, [policies, searchQuery]);

  async function handleCreatePolicy(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "policy.create",
        authRequired,
        jwtIssuer: authRequired ? jwtIssuer.trim() : undefined,
        jwtAudience: authRequired ? jwtAudience.trim() : undefined,
      });
      setFeedback({ tone: "ok", text: "Auth policy created." });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to create policy",
      });
    }
  }

  async function handleCreateApiKey(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId || !keyName.trim()) return;
    setFeedback(null);
    setMintedToken(null);
    setCopiedNotice(false);
    try {
      const result = await bffPost<{ data: ApiKeyItem }>(
        `/api/console/projects/${activeProjectId}/resources`,
        {
          action: "api-key.create",
          name: keyName.trim(),
          scope: keyScope.trim(),
          expiresInDays: Number.parseInt(keyExpiryDays, 10) || 90,
        },
      );
      setKeyName("");
      if (result.data?.token) {
        setMintedToken(result.data.token);
      }
      setFeedback({
        tone: "ok",
        text: "API key minted. Copy the token now; it will not be displayed again.",
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to mint API key",
      });
    }
  }

  async function handleRevokeApiKey(key: ApiKeyItem) {
    if (!activeProjectId) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "api-key.revoke",
        keyId: key.id,
      });
      setFeedback({
        tone: "ok",
        text: `API key ${key.prefix} revoked.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to revoke API key",
      });
    }
  }

  async function handleCreateRateLimit(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId || !rlName.trim()) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "rate-limit.create",
        name: rlName.trim(),
        rpm: Number.parseInt(rlRpm, 10),
        burst: Number.parseInt(rlBurst, 10),
        failMode: rlFailMode,
      });
      setRlName("");
      setFeedback({ tone: "ok", text: "Rate limit policy created." });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error ? err.message : "Failed to create rate limit",
      });
    }
  }

  async function handleCopyToken() {
    if (
      !mintedToken ||
      typeof navigator === "undefined" ||
      !navigator.clipboard
    )
      return;
    await navigator.clipboard.writeText(mintedToken);
    setCopiedNotice(true);
  }

  return (
    <div className="console-stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">ACCESS CONTROL &amp; QUOTAS</p>
          <h1>Policies, API Keys &amp; Rate Limits</h1>
        </div>
        {configured && authenticated ? (
          <div className="page-header-actions">
            <input
              type="search"
              className="filter-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter keys, prefixes, issuers…"
              aria-label="Filter policies, API keys, and rate limits"
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadData()}
              disabled={isLoading}
            >
              {isLoading ? "Loading..." : "Reload"}
            </button>
          </div>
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

      {mintedToken ? (
        <section
          className="notice-banner notice-token"
          aria-label="Newly minted API key token"
        >
          <div className="token-header">
            <strong>
              One-Time API Key Token — Store securely before dismissing
            </strong>
            <div className="action-cell">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCopyToken()}
              >
                {copiedNotice ? "Copied" : "Copy Token"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setMintedToken(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
          <code className="token-value">{mintedToken}</code>
        </section>
      ) : null}

      {configured && authenticated && activeProjectId ? (
        <>
          <section className="panel">
            <div className="panel-header">
              <h2>API Keys</h2>
              <span className="status-badge badge-neutral">
                {filteredApiKeys.length} / {apiKeys.length}
              </span>
            </div>

            <form className="grid-form" onSubmit={handleCreateApiKey}>
              <label>
                <span>Key Name</span>
                <input
                  type="text"
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="partner-billing-client"
                  required
                />
              </label>
              <label>
                <span>Scope</span>
                <input
                  type="text"
                  value={keyScope}
                  onChange={(e) => setKeyScope(e.target.value)}
                  placeholder="edge:invoke"
                  required
                />
              </label>
              <label>
                <span>Expires In (days)</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={keyExpiryDays}
                  onChange={(e) => setKeyExpiryDays(e.target.value)}
                  required
                />
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary">
                  Mint API Key
                </button>
              </div>
            </form>

            {filteredApiKeys.length === 0 ? (
              <p className="empty-state">
                {apiKeys.length === 0
                  ? "No API keys issued yet."
                  : "No API keys match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Prefix</th>
                      <th>Name</th>
                      <th>Scope</th>
                      <th>Status</th>
                      <th>Expires</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredApiKeys.map((key) => {
                      const isRevoked =
                        Boolean(key.revoked_at) || key.status === "revoked";
                      return (
                        <tr key={key.id}>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{key.prefix}</span>
                              <CopyButton
                                value={key.prefix}
                                label=""
                                ariaLabel={`Copy key prefix ${key.prefix}`}
                              />
                            </span>
                          </td>
                          <td>{key.name ?? "—"}</td>
                          <td className="mono">{key.scope}</td>
                          <td>
                            <span
                              className={`status-badge ${
                                isRevoked ? "badge-danger" : "badge-ok"
                              }`}
                            >
                              {isRevoked ? "revoked" : "active"}
                            </span>
                          </td>
                          <td className="mono">
                            {formatTimestamp(key.expires_at)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-danger"
                              disabled={isRevoked}
                              onClick={() => void handleRevokeApiKey(key)}
                            >
                              Revoke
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

          <section className="panel">
            <div className="panel-header">
              <h2>Rate Limit Policies</h2>
              <span className="status-badge badge-neutral">
                {filteredRateLimits.length} / {rateLimits.length}
              </span>
            </div>

            <form className="grid-form" onSubmit={handleCreateRateLimit}>
              <label>
                <span>Policy Name</span>
                <input
                  type="text"
                  value={rlName}
                  onChange={(e) => setRlName(e.target.value)}
                  placeholder="strict-auth-tier"
                  required
                />
              </label>
              <label>
                <span>Requests / Min (rpm)</span>
                <input
                  type="number"
                  min={1}
                  max={10000000}
                  value={rlRpm}
                  onChange={(e) => setRlRpm(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Burst Capacity</span>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  value={rlBurst}
                  onChange={(e) => setRlBurst(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Fail Mode</span>
                <select
                  value={rlFailMode}
                  onChange={(e) =>
                    setRlFailMode(
                      e.target.value === "fail_open"
                        ? "fail_open"
                        : "fail_closed",
                    )
                  }
                >
                  <option value="fail_closed">fail_closed</option>
                  <option value="fail_open">fail_open</option>
                </select>
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary">
                  Create Rate Limit
                </button>
              </div>
            </form>

            {filteredRateLimits.length === 0 ? (
              <p className="empty-state">
                {rateLimits.length === 0
                  ? "No rate limits configured yet."
                  : "No rate limits match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>RPM</th>
                      <th>Burst</th>
                      <th>Fail Mode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRateLimits.map((rl) => (
                      <tr key={rl.id}>
                        <td>{rl.name}</td>
                        <td className="mono">{rl.rpm.toLocaleString()}</td>
                        <td className="mono">{rl.burst.toLocaleString()}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              rl.fail_mode === "fail_closed"
                                ? "badge-ok"
                                : "badge-warn"
                            }`}
                          >
                            {rl.fail_mode}
                          </span>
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
              <h2>JWT Auth Policies</h2>
              <span className="status-badge badge-neutral">
                {filteredPolicies.length} / {policies.length}
              </span>
            </div>

            <form className="grid-form" onSubmit={handleCreatePolicy}>
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={authRequired}
                  onChange={(e) => setAuthRequired(e.target.checked)}
                />
                <span>Require JWT Authentication</span>
              </label>
              <label>
                <span>JWT Issuer</span>
                <input
                  type="url"
                  value={jwtIssuer}
                  onChange={(e) => setJwtIssuer(e.target.value)}
                  disabled={!authRequired}
                />
              </label>
              <label>
                <span>JWT Audience</span>
                <input
                  type="text"
                  value={jwtAudience}
                  onChange={(e) => setJwtAudience(e.target.value)}
                  disabled={!authRequired}
                />
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn-secondary">
                  Create Auth Policy
                </button>
              </div>
            </form>

            {filteredPolicies.length === 0 ? (
              <p className="empty-state">
                {policies.length === 0
                  ? "No auth policies defined yet."
                  : "No auth policies match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Policy ID</th>
                      <th>Auth Required</th>
                      <th>Issuer</th>
                      <th>Audience</th>
                      <th>Gen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPolicies.map((pol) => {
                      const reqAuth =
                        pol.spec?.auth_required ?? pol.auth_required ?? false;
                      const iss = pol.spec?.jwt_issuer ?? pol.jwt_issuer ?? "—";
                      const aud =
                        pol.spec?.jwt_audience ?? pol.jwt_audience ?? "—";
                      return (
                        <tr key={pol.id}>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{pol.id.slice(0, 8)}</span>
                              <CopyButton
                                value={pol.id}
                                label="UUID"
                                ariaLabel={`Copy policy UUID ${pol.id}`}
                              />
                            </span>
                          </td>
                          <td>{reqAuth ? "Yes" : "No"}</td>
                          <td className="mono">{iss}</td>
                          <td className="mono">{aud}</td>
                          <td className="mono">gen-{pol.generation}</td>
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
