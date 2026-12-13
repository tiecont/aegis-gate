import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
  return address.port;
}

async function startDashboardServer(t, extraEnv = {}) {
  const port = await unusedPort();
  const env = {
    ...globalThis.process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    ...extraEnv,
  };
  if (!("AEGIS_CONTROL_API_URL" in extraEnv)) {
    delete env.AEGIS_CONTROL_API_URL;
  }

  const proc = spawn(
    globalThis.process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let diagnostics = "";
  proc.stdout.on("data", (data) => {
    diagnostics = (diagnostics + data.toString()).slice(-8000);
  });
  proc.stderr.on("data", (data) => {
    diagnostics = (diagnostics + data.toString()).slice(-8000);
  });
  t.after(async () => {
    if (proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      proc.kill("SIGTERM");
      await exited;
    }
  });

  const base = `http://127.0.0.1:${port}`;
  let response;
  for (let attempt = 0; attempt < 100; attempt++) {
    assert.equal(proc.exitCode, null, diagnostics);
    try {
      response = await fetch(base, { signal: AbortSignal.timeout(1000) });
      break;
    } catch {
      await delay(100);
    }
  }
  assert.ok(response, diagnostics);
  return { base, initialHomeResponse: response };
}

test(
  "local Next.js app serves public status and denies tenant-resource paths",
  { timeout: 30000 },
  async (t) => {
    const { base, initialHomeResponse: response } =
      await startDashboardServer(t);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-powered-by"), null);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      response.headers.get("content-security-policy"),
      /frame-ancestors 'none'/,
    );
    const html = await response.text();
    assert.match(html, /Not configured/);
    assert.match(html, /Disabled/);
    assert.match(html, /v2\.0\.0/);
    assert.match(html, /Open Operator Console/);
    assert.match(html, /75\/75 Strict-Ingress HTTP\/1\.1/);
    assert.match(html, /Ed25519 Signed Hot-Reload/);
    assert.doesNotMatch(html, /tenant-secret-sentinel/);
    for (const path of [
      "/api/projects/tenant-a",
      "/v1/projects/tenant-a",
      "/api/keys",
    ]) {
      const denied = await fetch(base + path, {
        headers: {
          "x-tenant-id": "tenant-secret-sentinel",
          authorization: "Bearer tenant-secret-sentinel",
        },
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(denied.status, 404, path);
      assert.doesNotMatch(await denied.text(), /tenant-secret-sentinel/);
    }

    // Unconfigured /console renders fail-closed offline state, and BFF returns 503.
    const consoleRes = await fetch(`${base}/console`, {
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(consoleRes.status, 200);
    const consoleHtml = await consoleRes.text();
    assert.match(consoleHtml, /Control Plane Offline/);
    assert.doesNotMatch(consoleHtml, /tenant-secret-sentinel/);

    const bffUnconfigured = await fetch(`${base}/api/console/overview`, {
      headers: { Cookie: "__Host-aegis-session=sess-123" },
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(bffUnconfigured.status, 503);
  },
);

test(
  "configured operator console and BFF enforce session, UUID validation, CSRF/Origin/Idempotency-Key forwarding, and error redaction",
  { timeout: 45000 },
  async (t) => {
    const orgId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const certId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const routeId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const keyId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const digest = "a".repeat(64);
    const recordedRequests = [];
    let simulateSecretLeakError = false;

    const mockServer = createHttpServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = globalThis.Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url, "http://127.0.0.1");
      recordedRequests.push({
        method: req.method,
        path: url.pathname,
        headers: { ...req.headers },
        body: rawBody ? JSON.parse(rawBody) : null,
      });

      res.setHeader("Content-Type", "application/json");
      if (simulateSecretLeakError && url.pathname.endsWith("/audit")) {
        res.statusCode = 500;
        res.end(
          JSON.stringify({
            error: {
              code: "internal_failure",
              message: "database failure with Bearer tenant-secret-sentinel",
            },
          }),
        );
        return;
      }

      if (url.pathname === "/v1/session") {
        res.end(
          JSON.stringify({
            issuer: "https://idp.aegisgate.local",
            subject: "ops-admin@aegisgate.local",
          }),
        );
        return;
      }
      if (url.pathname === "/v1/organizations") {
        res.end(
          JSON.stringify([{ id: orgId, name: "Acme Edge", role: "owner" }]),
        );
        return;
      }
      if (url.pathname === `/v1/organizations/${orgId}/projects`) {
        res.end(
          JSON.stringify([
            { id: projectId, organization_id: orgId, name: "Production API" },
          ]),
        );
        return;
      }
      if (url.pathname === `/v1/projects/${projectId}/domains`) {
        res.end(
          JSON.stringify([
            {
              id: "11111111-1111-4111-8111-111111111111",
              hostname: "api.acme.example",
              state: "active",
              expires_at: "2027-06-01T00:00:00Z",
              generation: 2,
            },
          ]),
        );
        return;
      }
      if (url.pathname === `/v1/projects/${projectId}/certificates`) {
        res.end(
          JSON.stringify([
            {
              id: certId,
              domain_id: "11111111-1111-4111-8111-111111111111",
              hostname: "api.acme.example",
              secret_ref: "vault://pki/acme/api",
              status: "active",
              expires_at: "2026-12-20T00:00:00Z",
              generation: 1,
            },
          ]),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname ===
          `/v1/projects/${projectId}/certificates/${certId}/rotate`
      ) {
        res.end(
          JSON.stringify({
            id: certId,
            hostname: "api.acme.example",
            secret_ref: "vault://pki/acme/api",
            status: "rotating",
            expires_at: "2027-12-01T00:00:00Z",
            generation: 2,
          }),
        );
        return;
      }
      if (url.pathname === `/v1/projects/${projectId}/routes`) {
        res.end(
          JSON.stringify([
            {
              id: routeId,
              generation: 3,
              state: "draft",
              spec: { path: "/v1/orders", methods: ["GET", "POST"] },
            },
          ]),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === `/v1/projects/${projectId}/routes/${routeId}/approve`
      ) {
        res.end(JSON.stringify({ decision_id: 9, route_id: routeId }));
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === `/v1/projects/${projectId}/api-keys`
      ) {
        res.end(
          JSON.stringify({
            id: keyId,
            name: "ci-runner",
            prefix: "agk_live_01",
            scope: "edge:invoke",
            expires_at: "2027-03-01T00:00:00Z",
            token: "agk_live_01_mock_once_token",
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === `/v1/projects/${projectId}/api-keys/${keyId}/revoke`
      ) {
        res.end(JSON.stringify({ status: "revoked" }));
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === `/v1/projects/${projectId}/rate-limits`
      ) {
        res.end(
          JSON.stringify({
            id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
            name: "strict-edge",
            rpm: 600,
            burst: 100,
            fail_mode: "fail_closed",
          }),
        );
        return;
      }
      if (url.pathname === `/v1/projects/${projectId}/nodes`) {
        res.end(
          JSON.stringify([
            {
              node_id: "edge-us-east-1",
              region: "us-east",
              applied_generation: 5,
              target_generation: 5,
              drifted: false,
              lkg_active: false,
              healthy: true,
              last_heartbeat_at: "2026-12-12T15:00:00Z",
            },
          ]),
        );
        return;
      }
      if (url.pathname === `/v1/projects/${projectId}/usage`) {
        res.end(
          JSON.stringify({
            total_requests: 125000,
            billed_units: 12500,
            status_2xx: 120000,
            status_4xx: 4500,
            status_5xx: 500,
            reconciliation_state: "reconciled",
            entries: [
              {
                event_id: "evt-1",
                route_id: routeId,
                period: "14:00",
                request_count: 60000,
                billed_units: 6000,
                status_2xx: 58000,
                status_4xx: 1800,
                status_5xx: 200,
                reconciliation_state: "reconciled",
                updated_at: "2026-12-12T14:00:00Z",
              },
              {
                event_id: "evt-2",
                route_id: routeId,
                period: "15:00",
                request_count: 65000,
                billed_units: 6500,
                status_2xx: 62000,
                status_4xx: 2700,
                status_5xx: 300,
                reconciliation_state: "reconciled",
                updated_at: "2026-12-12T15:00:00Z",
              },
            ],
          }),
        );
        return;
      }
      if (url.pathname === `/v1/projects/${projectId}/publications/preview`) {
        res.end(
          JSON.stringify({
            digest,
            payload: { generation: 5, tenants: [{ id: projectId }] },
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === `/v1/projects/${projectId}/publications`
      ) {
        res.end(
          JSON.stringify({
            deployment_id: "dep-006",
            generation: 6,
            payload_digest: digest,
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === `/v1/projects/${projectId}/publications/rollback`
      ) {
        res.end(
          JSON.stringify({
            deployment_id: "dep-007",
            generation: 7,
            payload_digest: digest,
            rollback_of: 5,
          }),
        );
        return;
      }
      res.end(JSON.stringify([]));
    });

    await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const mockAddress = mockServer.address();
    t.after(
      () =>
        new Promise((resolve, reject) =>
          mockServer.close((err) => (err ? reject(err) : resolve())),
        ),
    );

    const controlApiUrl = `http://127.0.0.1:${mockAddress.port}`;
    const { base } = await startDashboardServer(t, {
      AEGIS_CONTROL_API_URL: controlApiUrl,
    });

    const sessionCookie =
      "__Host-aegis-session=sess-valid-1; __Host-aegis-csrf=csrf-valid-1";

    // 1. Verify /console and all 5 subpages return 200, preserve CSP, and never expose tenant-secret-sentinel.
    const expectedPages = [
      ["/console", /Operational Summary/],
      ["/console/domains", /Domains &amp; Certificates|Domains & Certificates/],
      ["/console/routes", /Origin Pools, Endpoints/],
      ["/console/policies", /Policies, API Keys/],
      [
        "/console/releases",
        /Releases &amp; Audit Trail|Releases & Audit Trail/,
      ],
      [
        "/console/observability",
        /Edge Nodes &amp; Usage Metering|Edge Nodes & Usage Metering/,
      ],
    ];
    for (const [pagePath, headingRegex] of expectedPages) {
      const pageRes = await fetch(`${base}${pagePath}`, {
        headers: {
          Cookie: sessionCookie,
          "x-tenant-id": "tenant-secret-sentinel",
          authorization: "Bearer tenant-secret-sentinel",
        },
        signal: AbortSignal.timeout(3000),
      });
      assert.equal(pageRes.status, 200, pagePath);
      const csp = pageRes.headers.get("content-security-policy") ?? "";
      assert.match(csp, /frame-ancestors 'none'/);
      assert.match(csp, /form-action 'none'/);
      const html = await pageRes.text();
      assert.match(html, headingRegex, pagePath);
      assert.doesNotMatch(html, /tenant-secret-sentinel/, pagePath);
    }

    // 2. BFF rejects missing session cookie (401).
    const noAuthRes = await fetch(`${base}/api/console/overview`, {
      signal: AbortSignal.timeout(2000),
    });
    assert.equal(noAuthRes.status, 401);

    // 3. BFF rejects invalid UUIDs (400) before hitting upstream.
    const beforeInvalidCount = recordedRequests.length;
    const badUuidGet = await fetch(
      `${base}/api/console/projects/..%2Fsecret/resources?kind=domains`,
      {
        headers: { Cookie: sessionCookie },
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(badUuidGet.status, 400);
    const nextIdemKey = () => `op-${randomUUID()}`;
    const badUuidPost = await fetch(
      `${base}/api/console/projects/not-a-uuid/publications`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ digest, ttl_seconds: 900 }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(badUuidPost.status, 400);
    assert.equal(recordedRequests.length, beforeInvalidCount);

    // 4. BFF /api/console/overview forwards Cookie and returns normalized summary.
    const overviewRes = await fetch(`${base}/api/console/overview`, {
      headers: { Cookie: sessionCookie },
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(overviewRes.status, 200);
    const overviewData = await overviewRes.json();
    assert.equal(overviewData.activeProjectId, projectId);
    assert.equal(overviewData.summary.activeGeneration, 5);
    assert.equal(overviewData.summary.expiringCertCount, 1);
    assert.equal(overviewData.routes.length, 1);
    assert.equal(overviewData.usage.entries.length, 2);
    assert.equal(overviewData.usage.status_2xx, 120000);

    // 5. BFF publication workflow: preview -> publish -> rollback forwards headers end-to-end.
    const previewRes = await fetch(
      `${base}/api/console/projects/${projectId}/publications/preview`,
      {
        headers: { Cookie: sessionCookie },
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(previewRes.status, 200);
    const previewJson = await previewRes.json();
    assert.equal(previewJson.digest, digest);

    const publishIdemKey = nextIdemKey();
    const publishRes = await fetch(
      `${base}/api/console/projects/${projectId}/publications`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": publishIdemKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ digest, ttl_seconds: 900 }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(publishRes.status, 200);
    const publishJson = await publishRes.json();
    assert.equal(publishJson.generation, 6);

    const rollbackIdemKey = nextIdemKey();
    const rollbackRes = await fetch(
      `${base}/api/console/projects/${projectId}/publications/rollback`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": rollbackIdemKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ generation: 5, ttl_seconds: 900 }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(rollbackRes.status, 200);
    const rollbackJson = await rollbackRes.json();
    assert.equal(rollbackJson.rollback_of, 5);

    const upstreamPublish = recordedRequests.find(
      (r) =>
        r.method === "POST" &&
        r.path === `/v1/projects/${projectId}/publications`,
    );
    assert.ok(upstreamPublish);
    assert.equal(upstreamPublish.headers.origin, base);
    assert.equal(upstreamPublish.headers["x-csrf-token"], "csrf-valid-1");
    assert.equal(upstreamPublish.headers["idempotency-key"], publishIdemKey);
    assert.match(
      upstreamPublish.headers.cookie,
      /__Host-aegis-session=sess-valid-1/,
    );

    const upstreamRollback = recordedRequests.find(
      (r) =>
        r.method === "POST" &&
        r.path === `/v1/projects/${projectId}/publications/rollback`,
    );
    assert.ok(upstreamRollback);
    assert.equal(upstreamRollback.headers.origin, base);
    assert.equal(upstreamRollback.headers["x-csrf-token"], "csrf-valid-1");
    assert.equal(upstreamRollback.headers["idempotency-key"], rollbackIdemKey);

    // 6. BFF allowlisted resource mutations (rotate, api-key create/revoke, rate-limit, route approve) + private key guard.
    const routeApproveRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "route.approve",
          routeId,
          expectedGeneration: 3,
        }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(routeApproveRes.status, 200);
    const upstreamApprove = recordedRequests.find(
      (r) =>
        r.method === "POST" &&
        r.path === `/v1/projects/${projectId}/routes/${routeId}/approve`,
    );
    assert.equal(upstreamApprove?.headers["if-match"], '"3"');

    const rotateRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "certificate.rotate",
          certificateId: certId,
        }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(rotateRes.status, 200);

    const apiKeyCreateRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "api-key.create",
          name: "ci-runner",
          scope: "edge:invoke",
          expiresInDays: 90,
        }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(apiKeyCreateRes.status, 201);
    const apiKeyJson = await apiKeyCreateRes.json();
    assert.equal(apiKeyJson.data.token, "agk_live_01_mock_once_token");

    const apiKeyRevokeRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "api-key.revoke",
          keyId,
        }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(apiKeyRevokeRes.status, 200);

    const rateLimitRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "rate-limit.create",
          name: "strict-edge",
          rpm: 600,
          burst: 100,
          failMode: "fail_closed",
        }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(rateLimitRes.status, 201);

    const pemRejectRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: base,
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "certificate.create",
          domainId: "11111111-1111-4111-8111-111111111111",
          hostname: "api.acme.example",
          secretRef: "-----BEGIN PRIVATE KEY-----abc",
        }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(pemRejectRes.status, 400);

    // 7. Cross-origin mutation rejected (403) and upstream error sentinel redacted.
    const crossOriginRes = await fetch(
      `${base}/api/console/projects/${projectId}/publications`,
      {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          Origin: "https://evil.example",
          "X-CSRF-Token": "csrf-valid-1",
          "Idempotency-Key": nextIdemKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ digest, ttl_seconds: 900 }),
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(crossOriginRes.status, 403);

    simulateSecretLeakError = true;
    const errorLeakRes = await fetch(
      `${base}/api/console/projects/${projectId}/resources?kind=audit`,
      {
        headers: { Cookie: sessionCookie },
        signal: AbortSignal.timeout(2000),
      },
    );
    assert.equal(errorLeakRes.status, 500);
    const errorLeakBody = await errorLeakRes.text();
    assert.doesNotMatch(errorLeakBody, /tenant-secret-sentinel/);
  },
);
