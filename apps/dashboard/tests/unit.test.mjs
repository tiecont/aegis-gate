import test from "node:test";
import assert from "node:assert/strict";
import config from "../next.config.mjs";
import { foundation } from "../lib/foundation.mjs";
import {
  ControlApiError,
  assertValidUuid,
  buildUpstreamUrl,
  isValidUuid,
  redactErrorText,
  validateControlApiUrl,
} from "../lib/control-api.mjs";
import {
  buildFleetHealthMetrics,
  buildReleaseLineage,
  buildStatusBreakdown,
  buildTrafficSeries,
  buildTrafficSvgGeometry,
  formatCompactNumber,
} from "../lib/telemetry.ts";

test("unconfigured dashboard never advertises live tenant services", () => {
  assert.equal(foundation.management, "Not configured");
  assert.equal(foundation.traffic, "Disabled");
  assert.equal(Object.isFrozen(foundation), true);
});

test("browser security policy blocks framing and external connections on every path", async () => {
  const rules = await config.headers();
  assert.equal(rules[0].source, "/:path*");
  const headers = Object.fromEntries(
    rules[0].headers.map(({ key, value }) => [key.toLowerCase(), value]),
  );
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["x-frame-options"], "DENY");
  assert.match(headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.match(headers["content-security-policy"], /connect-src 'self'/);
  assert.match(headers["content-security-policy"], /form-action 'none'/);
  assert.equal(config.poweredByHeader, false);
});

test("control API URL validator allows HTTPS and explicit 127.0.0.1 loopback only", () => {
  assert.deepEqual(
    validateControlApiUrl("https://control.aegisgate.internal"),
    {
      ok: true,
      baseUrl: "https://control.aegisgate.internal",
    },
  );
  assert.deepEqual(validateControlApiUrl("https://127.0.0.1:8443/"), {
    ok: true,
    baseUrl: "https://127.0.0.1:8443",
  });
  assert.deepEqual(validateControlApiUrl("http://127.0.0.1:8080"), {
    ok: true,
    baseUrl: "http://127.0.0.1:8080",
  });
  assert.deepEqual(validateControlApiUrl("http://127.0.0.1"), {
    ok: true,
    baseUrl: "http://127.0.0.1",
  });

  for (const rejected of [
    undefined,
    null,
    "",
    "   ",
    " https://control.example.com",
    "https://control.example.com ",
    "https://control.example.com/v1\n",
    "http://control.example.com",
    "http://localhost:8080",
    "http://10.0.0.5:8080",
    "http://169.254.169.254",
    "https://user:pass@control.example.com",
    "https://token@127.0.0.1:8443",
    "https://control.example.com/v1",
    "https://control.example.com?debug=1",
    "https://control.example.com#frag",
    "ftp://control.example.com",
    "not-a-url",
  ]) {
    const result = validateControlApiUrl(rejected);
    assert.equal(
      result.ok,
      false,
      `Expected rejection for ${String(rejected)}`,
    );
  }
});

test("UUID validator blocks path traversal and non-UUID identifiers", () => {
  const validId = "11111111-2222-4333-8444-555555555555";
  assert.equal(isValidUuid(validId), true);
  assert.equal(assertValidUuid(validId, "project"), validId);

  for (const invalid of [
    "",
    "tenant-a",
    "../secret",
    "11111111-2222-4333-8444-555555555555/../../etc",
    "%2e%2e%2fsecret",
    "11111111-2222-4333-8444-555555555555?x=1",
    "11111111-2222-4333-8444-555555555555#hash",
    "11111111-2222-4333-8444-55555555555g",
    null,
    123,
  ]) {
    assert.equal(
      isValidUuid(invalid),
      false,
      `Expected invalid for ${String(invalid)}`,
    );
    assert.throws(
      () => assertValidUuid(invalid, "project"),
      (err) => err instanceof ControlApiError && err.status === 400,
    );
  }

  assert.equal(
    buildUpstreamUrl(
      "http://127.0.0.1:9000",
      `/v1/projects/${validId}/domains`,
    ),
    `http://127.0.0.1:9000/v1/projects/${validId}/domains`,
  );
  assert.throws(
    () => buildUpstreamUrl("http://example.com", "/v1/session"),
    (err) => err instanceof ControlApiError && err.status === 503,
  );
  assert.throws(
    () => buildUpstreamUrl("https://control.example.com", "/admin/secrets"),
    (err) => err instanceof ControlApiError && err.status === 400,
  );
});

test("error redaction strips bearer tokens, cookies, CSRF headers, and private keys", () => {
  const redacted = redactErrorText(
    "Upstream failed Authorization: Bearer tenant-secret-sentinel; Cookie: __Host-aegis-session=tenant-secret-sentinel; X-CSRF-Token: tenant-secret-sentinel; token=tenant-secret-sentinel",
  );
  assert.doesNotMatch(redacted, /tenant-secret-sentinel/);
  assert.match(redacted, /\[REDACTED\]/);

  const keyRedacted = redactErrorText(
    "Invalid key -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----",
  );
  assert.doesNotMatch(keyRedacted, /MIIEvQIBADANBg/);
  assert.match(keyRedacted, /\[REDACTED_KEY\]/);

  const err = new ControlApiError(
    500,
    "BAD_CODE_SHOULD_SANITIZE",
    "Bearer tenant-secret-sentinel failed",
  );
  assert.doesNotMatch(err.message, /tenant-secret-sentinel/);
  assert.equal(err.code, "control_api_error");
});

test("telemetry traffic series normalizes chronological buckets and keeps empty usage honest", () => {
  const empty = buildTrafficSeries(null);
  assert.equal(empty.hasData, false);
  assert.deepEqual(empty.points, []);
  const emptyGeom = buildTrafficSvgGeometry(empty);
  assert.equal(emptyGeom.linePath, "");
  assert.equal(emptyGeom.areaPath, "");
  assert.equal(emptyGeom.yTicks.length, 3);

  const single = buildTrafficSeries({
    total_requests: 120,
    billed_units: 12,
    reconciliation_state: "reconciled",
    entries: [
      {
        period: "10:00",
        request_count: 120,
        billed_units: 12,
        status_4xx: 3,
        status_5xx: 1,
        reconciliation_state: "reconciled",
      },
    ],
  });
  assert.equal(single.hasData, true);
  assert.equal(single.points.length, 1);
  assert.equal(single.points[0].errors, 4);
  const singleGeom = buildTrafficSvgGeometry(single);
  assert.match(singleGeom.linePath, /^M /);
  assert.doesNotMatch(singleGeom.linePath, /NaN/);

  const multi = buildTrafficSeries({
    total_requests: 500,
    billed_units: 50,
    reconciliation_state: "reconciled",
    entries: [
      {
        window_start: "2026-12-13T10:15:00Z",
        request_count: 300,
        billed_units: 30,
        status_4xx: 10,
        status_5xx: 5,
        reconciliation_state: "reconciled",
      },
      {
        window_start: "2026-12-13T10:00:00Z",
        request_count: 200,
        billed_units: 20,
        status_4xx: 2,
        status_5xx: 0,
        reconciliation_state: "reconciled",
      },
    ],
  });
  assert.equal(multi.points[0].label, "10:00");
  assert.equal(multi.points[1].label, "10:15");
  assert.equal(multi.maxRequests, 300);
  assert.equal(multi.totalErrors, 17);
  const multiGeom = buildTrafficSvgGeometry(multi);
  assert.equal(multiGeom.points.length, 2);
  assert.ok(multiGeom.points[0].x < multiGeom.points[1].x);
});

test("fleet health ring metrics clamp bounds and compute valid dash segments", () => {
  const zero = buildFleetHealthMetrics(0, 0, 0);
  assert.equal(zero.statusLabel, "No Nodes");
  assert.deepEqual(zero.segments, []);

  const healthy = buildFleetHealthMetrics(4, 0, 0);
  assert.equal(healthy.statusLabel, "All Synced");
  assert.equal(healthy.healthyRatio, 1);
  assert.equal(healthy.segments.length, 1);
  assert.equal(healthy.segments[0].key, "synced");

  const mixed = buildFleetHealthMetrics(10, 2, 1);
  assert.equal(mixed.statusLabel, "LKG Fallback");
  assert.equal(mixed.synced, 8);
  assert.equal(mixed.segments.length, 3);
  const segCountSum = mixed.segments.reduce((acc, s) => acc + s.count, 0);
  assert.equal(segCountSum, 10);

  const clamped = buildFleetHealthMetrics(2, 5, 3);
  const clampedSum = clamped.segments.reduce((acc, s) => acc + s.count, 0);
  assert.equal(clampedSum, 2);
});

test("status breakdown, release lineage, and compact numbers format cleanly", () => {
  const noBreakdown = buildStatusBreakdown({
    total_requests: 125000,
    billed_units: 12500,
    reconciliation_state: "reconciled",
    entries: [],
  });
  assert.equal(noBreakdown.hasBreakdown, false);
  assert.equal(noBreakdown.total, 125000);

  const withBreakdown = buildStatusBreakdown({
    total_requests: 1000,
    billed_units: 100,
    status_2xx: 950,
    status_4xx: 40,
    status_5xx: 10,
    reconciliation_state: "reconciled",
  });
  assert.equal(withBreakdown.hasBreakdown, true);
  assert.equal(withBreakdown.pct2xx, 95);
  assert.equal(withBreakdown.pct4xx, 4);
  assert.equal(withBreakdown.pct5xx, 1);

  const lineage = buildReleaseLineage(
    [
      {
        sequence: 1,
        action: "publication.publish",
        outcome: "allowed",
        resource_id: "gen-4",
        at: "2026-12-13T01:00:00Z",
      },
      {
        sequence: 2,
        action: "publication.rollback",
        outcome: "allowed",
        resource_id: "gen-5",
        at: "2026-12-13T02:00:00Z",
      },
    ],
    5,
    "a".repeat(64),
  );
  assert.equal(lineage.length, 2);
  assert.equal(lineage[0].isLatest, true);
  assert.equal(lineage[0].isRollback, true);
  assert.equal(lineage[0].generation, 5);

  assert.equal(formatCompactNumber(950), "950");
  assert.equal(formatCompactNumber(12500), "12.5K");
  assert.equal(formatCompactNumber(2400000), "2.4M");
});
