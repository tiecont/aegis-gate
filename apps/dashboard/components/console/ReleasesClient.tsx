"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import type {
  AuditEvent,
  PublicationPreview,
  PublicationResult,
} from "../../lib/control-api.mjs";
import { buildReleaseLineage } from "../../lib/telemetry";
import { useConsole } from "./ConsoleContext";
import { CopyButton } from "./CopyButton";
import { bffGet, bffPost, formatTimestamp } from "./console-client";

export function ReleasesClient() {
  const {
    configured,
    authenticated,
    activeProjectId,
    overview,
    refreshOverview,
  } = useConsole();
  const [preview, setPreview] = useState<PublicationPreview | null>(null);
  const [lastRelease, setLastRelease] = useState<PublicationResult | null>(
    null,
  );
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [ttlSeconds, setTtlSeconds] = useState("900");
  const [rollbackGen, setRollbackGen] = useState("1");
  const [auditQuery, setAuditQuery] = useState("");
  const [isWorking, setIsWorking] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const loadAudit = useCallback(async () => {
    if (!configured || !authenticated || !activeProjectId) return;
    try {
      const res = await bffGet<{ data: AuditEvent[] }>(
        `/api/console/projects/${activeProjectId}/resources?kind=audit`,
      );
      setAuditEvents(Array.isArray(res.data) ? res.data : []);
    } catch {
      // Keep page operable even if audit feed is empty or degraded
    }
  }, [activeProjectId, authenticated, configured]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const lineageNodes = useMemo(
    () =>
      buildReleaseLineage(
        auditEvents,
        lastRelease?.generation ?? overview?.summary.activeGeneration ?? 0,
        lastRelease?.payload_digest ?? overview?.summary.activeDigest ?? null,
      ),
    [
      auditEvents,
      lastRelease?.generation,
      lastRelease?.payload_digest,
      overview?.summary.activeDigest,
      overview?.summary.activeGeneration,
    ],
  );

  const filteredAudit = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return auditEvents;
    return auditEvents.filter(
      (ev) =>
        ev.action.toLowerCase().includes(q) ||
        ev.outcome.toLowerCase().includes(q) ||
        (ev.resource_id ?? "").toLowerCase().includes(q) ||
        String(ev.sequence).includes(q),
    );
  }, [auditEvents, auditQuery]);

  async function handlePreview() {
    if (!activeProjectId) return;
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await bffGet<PublicationPreview>(
        `/api/console/projects/${activeProjectId}/publications/preview`,
      );
      setPreview(result);
      setFeedback({
        tone: "ok",
        text: `Compiled canonical snapshot digest ${result.digest.slice(0, 16)}…`,
      });
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to preview bundle digest",
      });
    } finally {
      setIsWorking(false);
    }
  }

  async function handlePublish(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId || !preview?.digest) return;
    setIsWorking(true);
    setFeedback(null);
    try {
      const ttl = Number.parseInt(ttlSeconds, 10) || 900;
      const result = await bffPost<PublicationResult>(
        `/api/console/projects/${activeProjectId}/publications`,
        {
          digest: preview.digest,
          ttl_seconds: ttl,
        },
      );
      setLastRelease(result);
      if (result.generation > 1) {
        setRollbackGen(String(result.generation - 1));
      }
      setFeedback({
        tone: "ok",
        text: `Published signed generation gen-${result.generation} (${result.deployment_id}).`,
      });
      await Promise.all([loadAudit(), refreshOverview()]);
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Publication failed",
      });
    } finally {
      setIsWorking(false);
    }
  }

  async function handleRollback(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId) return;
    const generation = Number.parseInt(rollbackGen, 10);
    if (!Number.isInteger(generation) || generation < 1) {
      setFeedback({
        tone: "error",
        text: "Rollback target generation must be a positive integer.",
      });
      return;
    }
    setIsWorking(true);
    setFeedback(null);
    try {
      const ttl = Number.parseInt(ttlSeconds, 10) || 900;
      const result = await bffPost<PublicationResult>(
        `/api/console/projects/${activeProjectId}/publications/rollback`,
        {
          generation,
          ttl_seconds: ttl,
        },
      );
      setLastRelease(result);
      setFeedback({
        tone: "ok",
        text: `Rolled back to gen-${generation}; active generation is now gen-${result.generation}.`,
      });
      await Promise.all([loadAudit(), refreshOverview()]);
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Rollback failed",
      });
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <div className="console-stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">SIGNED CONFIG PUBLICATION</p>
          <h1>Releases &amp; Audit Trail</h1>
        </div>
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
              <h2>1. Preview Bundle Digest &amp; 2. Approve &amp; Publish</h2>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handlePreview()}
                disabled={isWorking}
              >
                Preview Bundle Digest
              </button>
            </div>

            {preview ? (
              <div className="digest-box">
                <div className="digest-meta">
                  <span className="kpi-label">Canonical SHA-256 Digest</span>
                  <div className="cell-with-copy">
                    <code className="mono">{preview.digest}</code>
                    <CopyButton
                      value={preview.digest}
                      label="Copy Digest"
                      compact={false}
                      ariaLabel="Copy canonical preview SHA-256 digest"
                    />
                  </div>
                </div>
                <form className="inline-form" onSubmit={handlePublish}>
                  <label>
                    <span>Snapshot TTL (seconds, 60–86400)</span>
                    <input
                      type="number"
                      min={60}
                      max={86400}
                      value={ttlSeconds}
                      onChange={(e) => setTtlSeconds(e.target.value)}
                      required
                    />
                  </label>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={isWorking}
                  >
                    Approve &amp; Publish
                  </button>
                </form>
              </div>
            ) : (
              <p className="empty-state">
                Run &ldquo;Preview Bundle Digest&rdquo; to compute the canonical
                snapshot SHA-256 digest before publishing.
              </p>
            )}

            {lastRelease ? (
              <div className="release-summary">
                <span className="cell-with-copy">
                  Deployment:{" "}
                  <code className="mono">{lastRelease.deployment_id}</code>
                  <CopyButton value={lastRelease.deployment_id} label="" />
                </span>
                <span>
                  Generation:{" "}
                  <code className="mono">gen-{lastRelease.generation}</code>
                </span>
                <span className="cell-with-copy">
                  Digest:{" "}
                  <code className="mono">
                    {lastRelease.payload_digest.slice(0, 16)}…
                  </code>
                  <CopyButton value={lastRelease.payload_digest} label="Hash" />
                </span>
              </div>
            ) : null}
          </section>

          <section
            className="panel"
            aria-label="Signed release lineage timeline"
          >
            <div className="panel-header">
              <h2>Signed Release Lineage Timeline</h2>
              <span className="status-badge badge-ok">
                Ed25519 · RFC 8785 JCS
              </span>
            </div>

            {lineageNodes.length === 0 ? (
              <p className="empty-state">
                No signed configuration generations published yet for this
                project.
              </p>
            ) : (
              <ol className="release-timeline">
                {lineageNodes.map((node) => (
                  <li
                    key={node.key}
                    className={
                      node.isLatest
                        ? "timeline-item is-active-gen"
                        : "timeline-item"
                    }
                  >
                    <div className="timeline-marker" aria-hidden="true" />
                    <div className="timeline-content">
                      <div className="timeline-top">
                        <strong className="mono">
                          {node.generation !== null
                            ? `gen-${node.generation}`
                            : `seq-#${node.sequence}`}
                        </strong>
                        <span className="mono timeline-action">
                          {node.action}
                        </span>
                        {node.isLatest ? (
                          <span className="status-badge badge-ok">
                            Active / Promoted
                          </span>
                        ) : null}
                        {node.isRollback ? (
                          <span className="status-badge badge-warn">
                            Rollback
                          </span>
                        ) : null}
                        <span
                          className={`status-badge ${
                            node.outcome === "allowed" ||
                            node.outcome === "succeeded" ||
                            node.outcome === "ok"
                              ? "badge-ok"
                              : "badge-danger"
                          }`}
                        >
                          {node.outcome}
                        </span>
                      </div>
                      <div className="timeline-meta">
                        {node.digest ? (
                          <span className="cell-with-copy mono">
                            <span>
                              Digest: {node.digest.slice(0, 20)}
                              {node.digest.length > 20 ? "…" : ""}
                            </span>
                            <CopyButton
                              value={node.digest}
                              label="Digest"
                              ariaLabel={`Copy release digest ${node.digest}`}
                            />
                          </span>
                        ) : null}
                        {node.at ? (
                          <span className="mono">
                            {formatTimestamp(node.at)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>3. 1-Click Rollback</h2>
            </div>
            <form className="inline-form" onSubmit={handleRollback}>
              <label>
                <span>Target Historical Generation</span>
                <input
                  type="number"
                  min={1}
                  value={rollbackGen}
                  onChange={(e) => setRollbackGen(e.target.value)}
                  required
                />
              </label>
              <button
                type="submit"
                className="btn btn-danger"
                disabled={isWorking}
              >
                1-Click Rollback
              </button>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>Immutable Audit Trail</h2>
              <div className="page-header-actions">
                <input
                  type="search"
                  className="filter-input"
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  placeholder="Filter action, outcome, resource…"
                  aria-label="Filter immutable audit events"
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void loadAudit()}
                >
                  Refresh Audit
                </button>
              </div>
            </div>
            {filteredAudit.length === 0 ? (
              <p className="empty-state">
                {auditEvents.length === 0
                  ? "No audit events recorded yet."
                  : "No audit events match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Seq</th>
                      <th>Action</th>
                      <th>Outcome</th>
                      <th>Resource</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAudit.map((event) => (
                      <tr key={event.sequence}>
                        <td className="mono">#{event.sequence}</td>
                        <td className="mono">{event.action}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              event.outcome === "allowed" ||
                              event.outcome === "succeeded" ||
                              event.outcome === "ok"
                                ? "badge-ok"
                                : "badge-danger"
                            }`}
                          >
                            {event.outcome}
                          </span>
                        </td>
                        <td className="mono">
                          {event.resource_id ? (
                            <span className="cell-with-copy">
                              <span>{event.resource_id}</span>
                              <CopyButton value={event.resource_id} label="" />
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="mono">{formatTimestamp(event.at)}</td>
                      </tr>
                    ))}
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
