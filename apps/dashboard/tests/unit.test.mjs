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
