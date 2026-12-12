"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  AuditEvent,
  PublicationPreview,
  PublicationResult,
} from "../../lib/control-api.mjs";
import { useConsole } from "./ConsoleContext";
import { bffGet, bffPost, formatTimestamp } from "./console-client";

export function ReleasesClient() {
  const { configured, authenticated, activeProjectId, refreshOverview } =
    useConsole();
  const [preview, setPreview] = useState<PublicationPreview | null>(null);
  const [lastRelease, setLastRelease] = useState<PublicationResult | null>(
    null,
  );
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [ttlSeconds, setTtlSeconds] = useState("900");
  const [rollbackGen, setRollbackGen] = useState("1");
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
                  <code className="mono">{preview.digest}</code>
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
                <span>
                  Deployment:{" "}
                  <code className="mono">{lastRelease.deployment_id}</code>
                </span>
                <span>
                  Generation:{" "}
                  <code className="mono">gen-{lastRelease.generation}</code>
                </span>
                <span>
                  Digest:{" "}
                  <code className="mono">
                    {lastRelease.payload_digest.slice(0, 16)}…
                  </code>
                </span>
              </div>
            ) : null}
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
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void loadAudit()}
              >
                Refresh Audit
              </button>
            </div>
            {auditEvents.length === 0 ? (
              <p className="empty-state">No audit events recorded yet.</p>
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
                    {auditEvents.map((event) => (
                      <tr key={event.sequence}>
                        <td className="mono">#{event.sequence}</td>
                        <td className="mono">{event.action}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              event.outcome === "allowed"
                                ? "badge-ok"
                                : "badge-danger"
                            }`}
                          >
                            {event.outcome}
                          </span>
                        </td>
                        <td className="mono">{event.resource_id ?? "—"}</td>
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
