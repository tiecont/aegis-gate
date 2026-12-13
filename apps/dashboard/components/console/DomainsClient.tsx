"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import type { DomainClaim, TlsCertificate } from "../../lib/control-api.mjs";
import { useConsole } from "./ConsoleContext";
import { CopyButton } from "./CopyButton";
import {
  bffGet,
  bffPost,
  formatTimestamp,
  isExpiringSoon,
} from "./console-client";

const PRIVATE_KEY_MARKER =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|PRIVATE[_\s-]?KEY/i;

export function DomainsClient() {
  const { configured, authenticated, activeProjectId } = useConsole();
  const [domains, setDomains] = useState<DomainClaim[]>([]);
  const [certificates, setCertificates] = useState<TlsCertificate[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [newHostname, setNewHostname] = useState("");
  const [certDomainId, setCertDomainId] = useState("");
  const [certHostname, setCertHostname] = useState("");
  const [certSecretRef, setCertSecretRef] = useState("");

  const loadData = useCallback(async () => {
    if (!configured || !authenticated || !activeProjectId) return;
    setIsLoading(true);
    try {
      const [domainsRes, certsRes] = await Promise.all([
        bffGet<{ data: DomainClaim[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=domains`,
        ),
        bffGet<{ data: TlsCertificate[] }>(
          `/api/console/projects/${activeProjectId}/resources?kind=certificates`,
        ),
      ]);
      const nextDomains = Array.isArray(domainsRes.data) ? domainsRes.data : [];
      setDomains(nextDomains);
      setCertificates(Array.isArray(certsRes.data) ? certsRes.data : []);
      if (nextDomains.length > 0 && !certDomainId) {
        setCertDomainId(nextDomains[0].id);
        setCertHostname(nextDomains[0].hostname);
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load domains",
      });
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, authenticated, certDomainId, configured]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredDomains = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return domains;
    return domains.filter(
      (d) =>
        d.hostname.toLowerCase().includes(q) ||
        d.state.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q),
    );
  }, [domains, searchQuery]);

  const filteredCertificates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return certificates;
    return certificates.filter(
      (c) =>
        c.hostname.toLowerCase().includes(q) ||
        c.secret_ref.toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q),
    );
  }, [certificates, searchQuery]);

  async function handleCreateDomain(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId || !newHostname.trim()) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "domain.create",
        hostname: newHostname.trim(),
      });
      setNewHostname("");
      setFeedback({ tone: "ok", text: "Domain verification claim created." });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to create domain",
      });
    }
  }

  async function handleCreateCertificate(event: FormEvent) {
    event.preventDefault();
    if (!activeProjectId) return;
    if (PRIVATE_KEY_MARKER.test(certSecretRef)) {
      setFeedback({
        tone: "error",
        text: "Security violation: never paste private keys. Enter a secret_ref pointer only.",
      });
      return;
    }
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "certificate.create",
        domainId: certDomainId.trim(),
        hostname: certHostname.trim(),
        secretRef: certSecretRef.trim(),
      });
      setCertSecretRef("");
      setFeedback({
        tone: "ok",
        text: "TLS certificate reference registered.",
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to register certificate reference",
      });
    }
  }

  async function handleRotateCertificate(cert: TlsCertificate) {
    if (!activeProjectId) return;
    setFeedback(null);
    try {
      await bffPost(`/api/console/projects/${activeProjectId}/resources`, {
        action: "certificate.rotate",
        certificateId: cert.id,
      });
      setFeedback({
        tone: "ok",
        text: `Rotation triggered for ${cert.hostname}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error ? err.message : "Certificate rotation failed",
      });
    }
  }

  return (
    <div className="console-stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">INGRESS IDENTITY &amp; TLS</p>
          <h1>Domains &amp; Certificates</h1>
        </div>
        {configured && authenticated ? (
          <div className="page-header-actions">
            <input
              type="search"
              className="filter-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter domains, secret_ref, UUID…"
              aria-label="Filter domains and certificates"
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

      {configured && authenticated && activeProjectId ? (
        <>
          <section className="panel">
            <div className="panel-header">
              <h2>Domain Ownership Verification</h2>
              <span className="status-badge badge-neutral">
                {filteredDomains.length} / {domains.length}
              </span>
            </div>
            <form className="inline-form" onSubmit={handleCreateDomain}>
              <label>
                <span>Hostname</span>
                <input
                  type="text"
                  value={newHostname}
                  onChange={(e) => setNewHostname(e.target.value)}
                  placeholder="api.customer.example"
                  required
                />
              </label>
              <button type="submit" className="btn btn-primary">
                Claim Domain
              </button>
            </form>

            {filteredDomains.length === 0 ? (
              <p className="empty-state">
                {domains.length === 0
                  ? "No domains claimed yet."
                  : "No domains match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Hostname</th>
                      <th>Status</th>
                      <th>DNS TXT Challenge</th>
                      <th>Expires</th>
                      <th>Gen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDomains.map((domain) => {
                      const txtChallenge =
                        domain.txt_name ??
                        `_aegisgate-challenge.${domain.hostname}`;
                      return (
                        <tr key={domain.id}>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{domain.hostname}</span>
                              <CopyButton
                                value={domain.id}
                                label="ID"
                                ariaLabel={`Copy domain UUID ${domain.id}`}
                              />
                            </span>
                          </td>
                          <td>
                            <span
                              className={`status-badge ${
                                domain.state === "active" ||
                                domain.state === "verified"
                                  ? "badge-ok"
                                  : domain.state === "expired"
                                    ? "badge-danger"
                                    : "badge-warn"
                              }`}
                            >
                              {domain.state}
                            </span>
                          </td>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{txtChallenge}</span>
                              <CopyButton
                                value={txtChallenge}
                                label=""
                                ariaLabel={`Copy DNS TXT challenge ${txtChallenge}`}
                              />
                            </span>
                          </td>
                          <td className="mono">
                            {formatTimestamp(domain.expires_at)}
                          </td>
                          <td className="mono">gen-{domain.generation}</td>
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
              <h2>TLS Certificates (Secret References Only)</h2>
              <span className="status-badge badge-neutral">
                {filteredCertificates.length} / {certificates.length}
              </span>
            </div>
            <div className="notice-banner notice-warn" role="note">
              <strong>Security Warning:</strong> Never paste private keys or PEM
              blobs into this console. Reference an external vault/KMS pointer
              (e.g., <code>vault://pki/tenants/prod/leaf-cert</code>) via{" "}
              <code>secret_ref</code> only.
            </div>

            <form
              className="grid-form"
              onSubmit={handleCreateCertificate}
              aria-label="Register certificate secret reference"
            >
              <label>
                <span>Domain</span>
                <select
                  value={certDomainId}
                  onChange={(e) => {
                    const selectedId = e.target.value;
                    setCertDomainId(selectedId);
                    const matched = domains.find((d) => d.id === selectedId);
                    if (matched) setCertHostname(matched.hostname);
                  }}
                  required
                >
                  <option value="">Select domain...</option>
                  {domains.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.hostname} ({d.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>SAN Hostname</span>
                <input
                  type="text"
                  value={certHostname}
                  onChange={(e) => setCertHostname(e.target.value)}
                  placeholder="api.customer.example"
                  required
                />
              </label>
              <label>
                <span>Secret Reference (secret_ref)</span>
                <input
                  type="text"
                  value={certSecretRef}
                  onChange={(e) => setCertSecretRef(e.target.value)}
                  placeholder="vault://pki/edge/api-customer-example"
                  required
                />
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary">
                  Register secret_ref
                </button>
              </div>
            </form>

            {filteredCertificates.length === 0 ? (
              <p className="empty-state">
                {certificates.length === 0
                  ? "No TLS certificates registered yet."
                  : "No certificates match the current filter."}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Hostname</th>
                      <th>Secret Ref</th>
                      <th>Status</th>
                      <th>Expiry Alert</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCertificates.map((cert) => {
                      const expiring = isExpiringSoon(cert.expires_at, 30);
                      return (
                        <tr key={cert.id}>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{cert.hostname}</span>
                              <CopyButton
                                value={cert.id}
                                label="ID"
                                ariaLabel={`Copy certificate UUID ${cert.id}`}
                              />
                            </span>
                          </td>
                          <td className="mono">
                            <span className="cell-with-copy">
                              <span>{cert.secret_ref}</span>
                              <CopyButton
                                value={cert.secret_ref}
                                label=""
                                ariaLabel={`Copy secret reference ${cert.secret_ref}`}
                              />
                            </span>
                          </td>
                          <td>
                            <span
                              className={`status-badge ${
                                cert.status === "active"
                                  ? "badge-ok"
                                  : "badge-warn"
                              }`}
                            >
                              {cert.status}
                            </span>
                          </td>
                          <td>
                            <span className="mono">
                              {formatTimestamp(cert.expires_at)}
                            </span>{" "}
                            {expiring ? (
                              <span className="status-badge badge-danger">
                                Expiring &lt;30d
                              </span>
                            ) : (
                              <span className="status-badge badge-ok">OK</span>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => void handleRotateCertificate(cert)}
                            >
                              Rotate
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
