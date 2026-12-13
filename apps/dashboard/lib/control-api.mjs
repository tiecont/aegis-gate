const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{1,48}$/;
const DEFAULT_TIMEOUT_MS = 8000;

export const ALLOWED_RESOURCE_KINDS = Object.freeze([
  "domains",
  "certificates",
  "origin-pools",
  "routes",
  "policies",
  "api-keys",
  "rate-limits",
  "nodes",
  "usage",
  "audit",
]);

export const ALLOWED_MUTATION_ACTIONS = Object.freeze([
  "domain.create",
  "certificate.create",
  "certificate.rotate",
  "origin-pool.create",
  "origin-pool.endpoint.create",
  "origin-pool.approve",
  "route.create",
  "route.approve",
  "route.retire",
  "policy.create",
  "api-key.create",
  "api-key.revoke",
  "rate-limit.create",
]);

export class ControlApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   */
  constructor(status, code, message) {
    super(redactErrorText(message));
    this.name = "ControlApiError";
    this.status = status;
    this.code = SAFE_CODE_PATTERN.test(code) ? code : "control_api_error";
  }
}

/**
 * Strip potential credentials, headers, and private key markers from diagnostic strings.
 * @param {unknown} input
 * @returns {string}
 */
export function redactErrorText(input) {
  if (typeof input !== "string" || input.length === 0) {
    return "Control plane error";
  }
  let sanitized = input.slice(0, 512);
  sanitized = sanitized.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
    "[REDACTED_KEY]",
  );
  sanitized = sanitized.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");
  sanitized = sanitized.replace(
    /\b(authorization|cookie|set-cookie|x-csrf-token|x-api-key|x-tenant-id)\s*[:=]\s*[^\r\n;]+/gi,
    "$1: [REDACTED]",
  );
  sanitized = sanitized.replace(
    /\b(token|secret|password|private_key|csrf|session)\s*[:=]\s*[^\s&;,\]["']+/gi,
    "$1=[REDACTED]",
  );
  sanitized = sanitized.replace(/\baegis_[A-Za-z0-9_-]+\b/g, "[REDACTED]");
  return sanitized;
}

/**
 * Validate AEGIS_CONTROL_API_URL from server environment.
 * Allows https://... or explicit loopback http://127.0.0.1[:port] / https://127.0.0.1[:port] only.
 * @param {string | undefined | null} rawUrl
 * @returns {{ ok: true, baseUrl: string } | { ok: false, reason: string }}
 */
export function validateControlApiUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return { ok: false, reason: "AEGIS_CONTROL_API_URL is not configured" };
  }
  // Reject whitespace and ASCII control characters explicitly.
  for (let index = 0; index < rawUrl.length; index++) {
    const code = rawUrl.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) {
      return {
        ok: false,
        reason:
          "AEGIS_CONTROL_API_URL must not contain whitespace or control characters",
      };
    }
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "AEGIS_CONTROL_API_URL is malformed" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      reason: "AEGIS_CONTROL_API_URL must not embed credentials",
    };
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    return {
      ok: false,
      reason: "AEGIS_CONTROL_API_URL must not include query or fragment",
    };
  }
  if (parsed.pathname !== "" && parsed.pathname !== "/") {
    return {
      ok: false,
      reason: "AEGIS_CONTROL_API_URL must not include a base path",
    };
  }
  if (parsed.protocol === "https:") {
    if (!parsed.hostname) {
      return { ok: false, reason: "AEGIS_CONTROL_API_URL requires a hostname" };
    }
    return { ok: true, baseUrl: parsed.origin };
  }
  if (parsed.protocol === "http:") {
    if (parsed.hostname !== "127.0.0.1") {
      return {
        ok: false,
        reason: "Plain HTTP is restricted to explicit 127.0.0.1 loopback",
      };
    }
    return { ok: true, baseUrl: parsed.origin };
  }
  return {
    ok: false,
    reason: "AEGIS_CONTROL_API_URL protocol must be https or loopback http",
  };
}

/**
 * Read and validate AEGIS_CONTROL_API_URL from process.env.
 * @returns {{ configured: true, baseUrl: string } | { configured: false, reason: string }}
 */
export function getControlApiConfig() {
  const result = validateControlApiUrl(
    globalThis.process?.env?.AEGIS_CONTROL_API_URL,
  );
  if (!result.ok) {
    return { configured: false, reason: result.reason };
  }
  return { configured: true, baseUrl: result.baseUrl };
}

/**
 * Strict RFC9562/UUID format guard blocking path traversal, slashes, and encoded segments.
 * @param {unknown} value
 * @returns {value is string}
 */
export function isValidUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * @param {unknown} value
 * @param {string} [label]
 * @returns {string}
 */
export function assertValidUuid(value, label = "identifier") {
  if (!isValidUuid(value)) {
    throw new ControlApiError(
      400,
      "invalid_identifier",
      `Invalid ${label} format`,
    );
  }
  return value;
}

/**
 * @param {number} status
 * @returns {string}
 */
function safeMessageForStatus(status) {
  switch (status) {
    case 400:
      return "Invalid request parameters";
    case 401:
      return "Authentication required";
    case 403:
      return "Access denied";
    case 404:
      return "Requested resource was not found";
    case 409:
      return "Resource revision or state conflict";
    case 429:
      return "Rate limit exceeded";
    case 502:
    case 503:
    case 504:
      return "Control plane service is unavailable";
    default:
      return "Control plane request failed";
  }
}

/**
 * @param {string} baseUrl
 * @param {string} path
 * @returns {string}
 */
export function buildUpstreamUrl(baseUrl, path) {
  const validation = validateControlApiUrl(baseUrl);
  if (!validation.ok) {
    throw new ControlApiError(
      503,
      "control_api_unconfigured",
      validation.reason,
    );
  }
  if (typeof path !== "string" || !path.startsWith("/v1/")) {
    throw new ControlApiError(400, "invalid_path", "Invalid control API path");
  }
  return `${validation.baseUrl}${path}`;
}

/**
 * @typedef {{ cookieHeader: string }} ControlAuth
 * @typedef {{ origin: string, csrfToken: string, idempotencyKey: string, ifMatch?: string }} MutationHeaders
 */

/**
 * Execute an authenticated server-to-control-plane HTTP request.
 * @param {string} method
 * @param {string} path
 * @param {ControlAuth} auth
 * @param {{ body?: unknown, mutation?: MutationHeaders, allowNotFound?: boolean, timeoutMs?: number }} [options]
 */
async function requestControlPlane(method, path, auth, options = {}) {
  const config = getControlApiConfig();
  if (!config.configured) {
    throw new ControlApiError(
      503,
      "control_api_unconfigured",
      "Control plane API is not configured",
    );
  }
  if (!auth || typeof auth.cookieHeader !== "string" || !auth.cookieHeader) {
    throw new ControlApiError(
      401,
      "authentication_required",
      "Authentication required",
    );
  }

  const targetUrl = buildUpstreamUrl(config.baseUrl, path);
  /** @type {Record<string, string>} */
  const headers = {
    Accept: "application/json",
    Cookie: auth.cookieHeader,
  };

  let encodedBody;
  if (method !== "GET" && method !== "HEAD") {
    if (!options.mutation) {
      throw new ControlApiError(
        400,
        "missing_mutation_headers",
        "Mutation headers are required",
      );
    }
    headers.Origin = options.mutation.origin;
    headers["X-CSRF-Token"] = options.mutation.csrfToken;
    headers["Idempotency-Key"] = options.mutation.idempotencyKey;
    if (options.mutation.ifMatch) {
      headers["If-Match"] = options.mutation.ifMatch;
    }
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      encodedBody = JSON.stringify(options.body);
    }
  }

  let response;
  try {
    response = await fetch(targetUrl, {
      method,
      headers,
      body: encodedBody,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch {
    throw new ControlApiError(
      503,
      "control_api_unreachable",
      "Control plane service is unreachable",
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw new ControlApiError(
      502,
      "unexpected_redirect",
      "Control plane returned an unexpected redirect",
    );
  }

  let payload = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (options.allowNotFound && response.status === 404) {
      return null;
    }
    const rawCode =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      payload.error &&
      typeof payload.error === "object" &&
      "code" in payload.error &&
      typeof payload.error.code === "string"
        ? payload.error.code
        : "control_api_error";
    const safeCode = SAFE_CODE_PATTERN.test(rawCode)
      ? rawCode
      : "control_api_error";
    throw new ControlApiError(
      response.status,
      safeCode,
      safeMessageForStatus(response.status),
    );
  }

  return payload;
}

/**
 * @param {ControlAuth} auth
 */
export async function getSession(auth) {
  return requestControlPlane("GET", "/v1/session", auth);
}

/**
 * @param {ControlAuth} auth
 */
export async function listOrganizations(auth) {
  return requestControlPlane("GET", "/v1/organizations", auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} orgId
 */
export async function listProjects(auth, orgId) {
  assertValidUuid(orgId, "organization");
  return requestControlPlane(
    "GET",
    `/v1/organizations/${orgId}/projects`,
    auth,
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listDomains(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/domains`, auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ hostname: string }} input
 * @param {MutationHeaders} mutation
 */
export async function createDomain(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/domains`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listCertificates(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "GET",
    `/v1/projects/${projectId}/certificates`,
    auth,
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ domain_id: string, hostname: string, secret_ref: string }} input
 * @param {MutationHeaders} mutation
 */
export async function createCertificate(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  assertValidUuid(input.domain_id, "domain");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/certificates`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {string} certificateId
 * @param {{ secret_ref?: string }} input
 * @param {MutationHeaders} mutation
 */
export async function rotateCertificate(
  auth,
  projectId,
  certificateId,
  input,
  mutation,
) {
  assertValidUuid(projectId, "project");
  assertValidUuid(certificateId, "certificate");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/certificates/${certificateId}/rotate`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listOriginPools(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "GET",
    `/v1/projects/${projectId}/origin-pools`,
    auth,
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ name: string }} input
 * @param {MutationHeaders} mutation
 */
export async function createOriginPool(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/origin-pools`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {string} poolId
 * @param {{ url: string }} input
 * @param {number} expectedGeneration
 * @param {MutationHeaders} mutation
 */
export async function createOriginEndpoint(
  auth,
  projectId,
  poolId,
  input,
  expectedGeneration,
  mutation,
) {
  assertValidUuid(projectId, "project");
  assertValidUuid(poolId, "origin pool");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/origin-pools/${poolId}/endpoints`,
    auth,
    {
      body: input,
      mutation: { ...mutation, ifMatch: `"${expectedGeneration}"` },
    },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {string} poolId
 * @param {number} expectedGeneration
 * @param {MutationHeaders} mutation
 */
export async function approveOriginPool(
  auth,
  projectId,
  poolId,
  expectedGeneration,
  mutation,
) {
  assertValidUuid(projectId, "project");
  assertValidUuid(poolId, "origin pool");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/origin-pools/${poolId}/approve`,
    auth,
    {
      body: {},
      mutation: { ...mutation, ifMatch: `"${expectedGeneration}"` },
    },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listRoutes(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/routes`, auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ domain_id: string, origin_pool_id: string, policy_id: string, path: string, methods: string[] }} input
 * @param {MutationHeaders} mutation
 */
export async function createRoute(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  assertValidUuid(input.domain_id, "domain");
  assertValidUuid(input.origin_pool_id, "origin pool");
  assertValidUuid(input.policy_id, "policy");
  return requestControlPlane("POST", `/v1/projects/${projectId}/routes`, auth, {
    body: input,
    mutation,
  });
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {string} routeId
 * @param {number} expectedGeneration
 * @param {MutationHeaders} mutation
 */
export async function approveRoute(
  auth,
  projectId,
  routeId,
  expectedGeneration,
  mutation,
) {
  assertValidUuid(projectId, "project");
  assertValidUuid(routeId, "route");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/routes/${routeId}/approve`,
    auth,
    {
      body: {},
      mutation: { ...mutation, ifMatch: `"${expectedGeneration}"` },
    },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {string} routeId
 * @param {number} expectedGeneration
 * @param {MutationHeaders} mutation
 */
export async function retireRoute(
  auth,
  projectId,
  routeId,
  expectedGeneration,
  mutation,
) {
  assertValidUuid(projectId, "project");
  assertValidUuid(routeId, "route");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/routes/${routeId}/retire`,
    auth,
    {
      body: {},
      mutation: { ...mutation, ifMatch: `"${expectedGeneration}"` },
    },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listPolicies(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/policies`, auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ auth_required: boolean, jwt_issuer?: string, jwt_audience?: string }} input
 * @param {MutationHeaders} mutation
 */
export async function createPolicy(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/policies`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listApiKeys(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/api-keys`, auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ name: string, scope: string, expires_in_days?: number }} input
 * @param {MutationHeaders} mutation
 */
export async function createApiKey(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/api-keys`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {string} keyId
 * @param {MutationHeaders} mutation
 */
export async function revokeApiKey(auth, projectId, keyId, mutation) {
  assertValidUuid(projectId, "project");
  assertValidUuid(keyId, "API key");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/api-keys/${keyId}/revoke`,
    auth,
    { body: {}, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listRateLimits(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "GET",
    `/v1/projects/${projectId}/rate-limits`,
    auth,
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ name: string, route_id?: string, rpm: number, burst: number, fail_mode: "fail_closed" | "fail_open" }} input
 * @param {MutationHeaders} mutation
 */
export async function createRateLimit(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  if (input.route_id) {
    assertValidUuid(input.route_id, "route");
  }
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/rate-limits`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function previewPublication(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "GET",
    `/v1/projects/${projectId}/publications/preview`,
    auth,
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ digest: string, ttl_seconds: number }} input
 * @param {MutationHeaders} mutation
 */
export async function publishPublication(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/publications`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 * @param {{ generation: number, ttl_seconds: number }} input
 * @param {MutationHeaders} mutation
 */
export async function rollbackPublication(auth, projectId, input, mutation) {
  assertValidUuid(projectId, "project");
  return requestControlPlane(
    "POST",
    `/v1/projects/${projectId}/publications/rollback`,
    auth,
    { body: input, mutation },
  );
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listEdgeNodes(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/nodes`, auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function getUsageSummary(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/usage`, auth);
}

/**
 * @param {ControlAuth} auth
 * @param {string} projectId
 */
export async function listAuditEvents(auth, projectId) {
  assertValidUuid(projectId, "project");
  return requestControlPlane("GET", `/v1/projects/${projectId}/audit`, auth);
}

/**
 * Fetch overview summary across session, organizations, projects, and optional active project.
 * @param {ControlAuth} auth
 * @param {string} [requestedProjectId]
 */
export async function getConsoleOverview(auth, requestedProjectId) {
  if (requestedProjectId !== undefined && requestedProjectId !== "") {
    assertValidUuid(requestedProjectId, "project");
  }
  const [principal, orgsRaw] = await Promise.all([
    getSession(auth),
    listOrganizations(auth),
  ]);
  const organizations = Array.isArray(orgsRaw) ? orgsRaw : [];
  let projects = [];
  if (organizations.length > 0 && isValidUuid(organizations[0]?.id)) {
    const projectsRaw = await listProjects(auth, organizations[0].id);
    projects = Array.isArray(projectsRaw) ? projectsRaw : [];
  }
  const activeProjectId =
    requestedProjectId && isValidUuid(requestedProjectId)
      ? requestedProjectId
      : isValidUuid(projects[0]?.id)
        ? projects[0].id
        : null;

  let activeGeneration = 0;
  let activeDigest = null;
  let previewError = null;
  let certificates = [];
  let nodes = [];
  let usage = null;
  let domains = [];
  let routes = [];

  if (activeProjectId) {
    const [domainsRes, certsRes, routesRes, nodesRes, usageRes, previewRes] =
      await Promise.allSettled([
        requestControlPlane(
          "GET",
          `/v1/projects/${activeProjectId}/domains`,
          auth,
          {
            allowNotFound: true,
          },
        ),
        requestControlPlane(
          "GET",
          `/v1/projects/${activeProjectId}/certificates`,
          auth,
          { allowNotFound: true },
        ),
        requestControlPlane(
          "GET",
          `/v1/projects/${activeProjectId}/routes`,
          auth,
          {
            allowNotFound: true,
          },
        ),
        requestControlPlane(
          "GET",
          `/v1/projects/${activeProjectId}/nodes`,
          auth,
          {
            allowNotFound: true,
          },
        ),
        requestControlPlane(
          "GET",
          `/v1/projects/${activeProjectId}/usage`,
          auth,
          {
            allowNotFound: true,
          },
        ),
        requestControlPlane(
          "GET",
          `/v1/projects/${activeProjectId}/publications/preview`,
          auth,
          { allowNotFound: true },
        ),
      ]);

    if (domainsRes.status === "fulfilled" && Array.isArray(domainsRes.value)) {
      domains = domainsRes.value;
    }
    if (certsRes.status === "fulfilled" && Array.isArray(certsRes.value)) {
      certificates = certsRes.value;
    }
    if (routesRes.status === "fulfilled" && Array.isArray(routesRes.value)) {
      routes = routesRes.value;
    }
    if (nodesRes.status === "fulfilled" && Array.isArray(nodesRes.value)) {
      nodes = nodesRes.value;
    }
    if (usageRes.status === "fulfilled" && usageRes.value) {
      usage = usageRes.value;
    }
    if (previewRes.status === "fulfilled" && previewRes.value) {
      activeDigest =
        typeof previewRes.value.digest === "string"
          ? previewRes.value.digest
          : null;
      const payload = previewRes.value.payload;
      if (
        payload &&
        typeof payload === "object" &&
        typeof payload.generation === "number"
      ) {
        activeGeneration = payload.generation;
      }
    } else if (previewRes.status === "rejected") {
      previewError =
        previewRes.reason instanceof ControlApiError
          ? previewRes.reason.code
          : "preview_unavailable";
    }
  }

  const nowMs = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const expiringCertCount = certificates.filter((cert) => {
    if (!cert || typeof cert.expires_at !== "string") return false;
    const expiryMs = Date.parse(cert.expires_at);
    return Number.isFinite(expiryMs) && expiryMs - nowMs <= thirtyDaysMs;
  }).length;

  const nodeDriftedCount = nodes.filter(
    (node) => node && (node.drifted === true || node.status === "drifted"),
  ).length;
  const nodeLkgCount = nodes.filter(
    (node) => node && node.lkg_active === true,
  ).length;

  return {
    connected: true,
    principal,
    organizations,
    projects,
    activeProjectId,
    summary: {
      activeGeneration,
      activeDigest,
      previewError,
      domainCount: domains.length,
      routeCount: routes.length,
      expiringCertCount,
      certificateCount: certificates.length,
      nodeTotalCount: nodes.length,
      nodeDriftedCount,
      nodeLkgCount,
      totalRequests:
        usage && typeof usage.total_requests === "number"
          ? usage.total_requests
          : usage && typeof usage.request_count === "number"
            ? usage.request_count
            : 0,
      billedUnits:
        usage && typeof usage.billed_units === "number"
          ? usage.billed_units
          : 0,
      reconciliationState:
        usage && typeof usage.reconciliation_state === "string"
          ? usage.reconciliation_state
          : "unknown",
    },
    nodes,
    certificates,
    domains,
    routes,
    usage,
  };
}
