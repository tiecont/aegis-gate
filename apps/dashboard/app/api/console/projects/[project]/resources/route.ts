import { NextRequest } from "next/server";
import {
  bffErrorResponse,
  jsonNoStore,
  requireBffAuth,
  requireMutationContext,
  requireProjectUuid,
} from "../../../../../../lib/bff";
import {
  ALLOWED_MUTATION_ACTIONS,
  ALLOWED_RESOURCE_KINDS,
  type ControlAuth,
  type MutationAction,
  type MutationHeaders,
  type ResourceKind,
  approveOriginPool,
  approveRoute,
  assertValidUuid,
  createApiKey,
  createCertificate,
  createDomain,
  createOriginEndpoint,
  createOriginPool,
  createPolicy,
  createRateLimit,
  createRoute,
  getUsageSummary,
  listApiKeys,
  listAuditEvents,
  listCertificates,
  listDomains,
  listEdgeNodes,
  listOriginPools,
  listPolicies,
  listRateLimits,
  listRoutes,
  retireRoute,
  revokeApiKey,
  rotateCertificate,
} from "../../../../../../lib/control-api.mjs";

const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|PRIVATE[_\s-]?KEY/i;

function isResourceKind(value: string | null): value is ResourceKind {
  return (
    typeof value === "string" &&
    (ALLOWED_RESOURCE_KINDS as readonly string[]).includes(value)
  );
}

function isMutationAction(value: unknown): value is MutationAction {
  return (
    typeof value === "string" &&
    (ALLOWED_MUTATION_ACTIONS as readonly string[]).includes(value)
  );
}

function readNonEmptyString(
  payload: Record<string, unknown>,
  key: string,
  maxLength = 512,
): string | null {
  const value = payload[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return null;
  return trimmed;
}

function readPositiveInt(
  payload: Record<string, unknown>,
  key: string,
  max = 9007199254740991,
): number | null {
  const value = payload[key];
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > max
  ) {
    return null;
  }
  return value;
}

function containsPrivateKeyMaterial(payload: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(payload)) {
    if (
      key === "private_key" ||
      key === "privateKey" ||
      key === "key_pem" ||
      key === "keyPem" ||
      key === "pem"
    ) {
      return true;
    }
    if (typeof value === "string" && PRIVATE_KEY_PATTERN.test(value)) {
      return true;
    }
  }
  return false;
}

async function fetchResourceKind(
  auth: ControlAuth,
  projectId: string,
  kind: ResourceKind,
): Promise<unknown> {
  switch (kind) {
    case "domains":
      return listDomains(auth, projectId);
    case "certificates":
      return listCertificates(auth, projectId);
    case "origin-pools":
      return listOriginPools(auth, projectId);
    case "routes":
      return listRoutes(auth, projectId);
    case "policies":
      return listPolicies(auth, projectId);
    case "api-keys":
      return listApiKeys(auth, projectId);
    case "rate-limits":
      return listRateLimits(auth, projectId);
    case "nodes":
      return listEdgeNodes(auth, projectId);
    case "usage":
      return getUsageSummary(auth, projectId);
    case "audit":
      return listAuditEvents(auth, projectId);
  }
}

async function dispatchMutation(
  auth: ControlAuth,
  projectId: string,
  action: MutationAction,
  body: Record<string, unknown>,
  mutation: MutationHeaders,
): Promise<{ status: number; data: unknown } | { errorResponse: Response }> {
  if (containsPrivateKeyMaterial(body)) {
    return {
      errorResponse: jsonNoStore(
        {
          error: {
            code: "private_key_forbidden",
            message:
              "Private key material must never be submitted; provide a secret_ref only",
          },
        },
        400,
      ),
    };
  }

  switch (action) {
    case "domain.create": {
      const hostname = readNonEmptyString(body, "hostname", 253);
      if (!hostname) {
        return {
          errorResponse: jsonNoStore(
            {
              error: { code: "invalid_input", message: "Hostname is required" },
            },
            400,
          ),
        };
      }
      return {
        status: 201,
        data: await createDomain(auth, projectId, { hostname }, mutation),
      };
    }

    case "certificate.create": {
      const domainId = readNonEmptyString(body, "domainId", 64);
      const hostname = readNonEmptyString(body, "hostname", 253);
      const secretRef = readNonEmptyString(body, "secretRef", 256);
      if (!domainId || !hostname || !secretRef) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "domainId, hostname, and secretRef are required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(domainId, "domain");
      return {
        status: 201,
        data: await createCertificate(
          auth,
          projectId,
          { domain_id: domainId, hostname, secret_ref: secretRef },
          mutation,
        ),
      };
    }

    case "certificate.rotate": {
      const certificateId = readNonEmptyString(body, "certificateId", 64);
      const secretRef = readNonEmptyString(body, "secretRef", 256) ?? undefined;
      if (!certificateId) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "certificateId is required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(certificateId, "certificate");
      return {
        status: 200,
        data: await rotateCertificate(
          auth,
          projectId,
          certificateId,
          secretRef ? { secret_ref: secretRef } : {},
          mutation,
        ),
      };
    }

    case "origin-pool.create": {
      const name = readNonEmptyString(body, "name", 128);
      if (!name) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "Origin pool name is required",
              },
            },
            400,
          ),
        };
      }
      return {
        status: 201,
        data: await createOriginPool(auth, projectId, { name }, mutation),
      };
    }

    case "origin-pool.endpoint.create": {
      const poolId = readNonEmptyString(body, "poolId", 64);
      const url = readNonEmptyString(body, "url", 512);
      const expectedGeneration = readPositiveInt(body, "expectedGeneration");
      if (!poolId || !url || !expectedGeneration) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message:
                  "poolId, url, and positive expectedGeneration are required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(poolId, "origin pool");
      return {
        status: 201,
        data: await createOriginEndpoint(
          auth,
          projectId,
          poolId,
          { url },
          expectedGeneration,
          mutation,
        ),
      };
    }

    case "origin-pool.approve": {
      const poolId = readNonEmptyString(body, "poolId", 64);
      const expectedGeneration = readPositiveInt(body, "expectedGeneration");
      if (!poolId || !expectedGeneration) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "poolId and positive expectedGeneration are required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(poolId, "origin pool");
      return {
        status: 200,
        data: await approveOriginPool(
          auth,
          projectId,
          poolId,
          expectedGeneration,
          mutation,
        ),
      };
    }

    case "route.create": {
      const domainId = readNonEmptyString(body, "domainId", 64);
      const originPoolId = readNonEmptyString(body, "originPoolId", 64);
      const policyId = readNonEmptyString(body, "policyId", 64);
      const path = readNonEmptyString(body, "path", 512);
      const rawMethods = Array.isArray(body.methods) ? body.methods : [];
      const methods = rawMethods.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      );
      if (
        !domainId ||
        !originPoolId ||
        !policyId ||
        !path ||
        methods.length === 0
      ) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message:
                  "domainId, originPoolId, policyId, path, and methods are required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(domainId, "domain");
      assertValidUuid(originPoolId, "origin pool");
      assertValidUuid(policyId, "policy");
      return {
        status: 201,
        data: await createRoute(
          auth,
          projectId,
          {
            domain_id: domainId,
            origin_pool_id: originPoolId,
            policy_id: policyId,
            path,
            methods,
          },
          mutation,
        ),
      };
    }

    case "route.approve": {
      const routeId = readNonEmptyString(body, "routeId", 64);
      const expectedGeneration = readPositiveInt(body, "expectedGeneration");
      if (!routeId || !expectedGeneration) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "routeId and positive expectedGeneration are required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(routeId, "route");
      return {
        status: 200,
        data: await approveRoute(
          auth,
          projectId,
          routeId,
          expectedGeneration,
          mutation,
        ),
      };
    }

    case "route.retire": {
      const routeId = readNonEmptyString(body, "routeId", 64);
      const expectedGeneration = readPositiveInt(body, "expectedGeneration");
      if (!routeId || !expectedGeneration) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "routeId and positive expectedGeneration are required",
              },
            },
            400,
          ),
        };
      }
      assertValidUuid(routeId, "route");
      return {
        status: 200,
        data: await retireRoute(
          auth,
          projectId,
          routeId,
          expectedGeneration,
          mutation,
        ),
      };
    }

    case "policy.create": {
      const authRequired = body.authRequired === true;
      const jwtIssuer = readNonEmptyString(body, "jwtIssuer", 256) ?? undefined;
      const jwtAudience =
        readNonEmptyString(body, "jwtAudience", 256) ?? undefined;
      if (authRequired && (!jwtIssuer || !jwtAudience)) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message:
                  "jwtIssuer and jwtAudience are required when authRequired is true",
              },
            },
            400,
          ),
        };
      }
      return {
        status: 201,
        data: await createPolicy(
          auth,
          projectId,
          {
            auth_required: authRequired,
            jwt_issuer: jwtIssuer,
            jwt_audience: jwtAudience,
          },
          mutation,
        ),
      };
    }

    case "api-key.create": {
      const name = readNonEmptyString(body, "name", 128);
      const scope = readNonEmptyString(body, "scope", 128);
      const expiresInDays = readPositiveInt(body, "expiresInDays", 3650);
      if (!name || !scope) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message: "name and scope are required",
              },
            },
            400,
          ),
        };
      }
      return {
        status: 201,
        data: await createApiKey(
          auth,
          projectId,
          {
            name,
            scope,
            ...(expiresInDays ? { expires_in_days: expiresInDays } : {}),
          },
          mutation,
        ),
      };
    }

    case "api-key.revoke": {
      const keyId = readNonEmptyString(body, "keyId", 64);
      if (!keyId) {
        return {
          errorResponse: jsonNoStore(
            { error: { code: "invalid_input", message: "keyId is required" } },
            400,
          ),
        };
      }
      assertValidUuid(keyId, "API key");
      return {
        status: 200,
        data: await revokeApiKey(auth, projectId, keyId, mutation),
      };
    }

    case "rate-limit.create": {
      const name = readNonEmptyString(body, "name", 128);
      const routeId = readNonEmptyString(body, "routeId", 64) ?? undefined;
      const rpm = readPositiveInt(body, "rpm", 10_000_000);
      const burst = readPositiveInt(body, "burst", 1_000_000);
      const failMode = body.failMode;
      if (
        !name ||
        !rpm ||
        !burst ||
        (failMode !== "fail_closed" && failMode !== "fail_open")
      ) {
        return {
          errorResponse: jsonNoStore(
            {
              error: {
                code: "invalid_input",
                message:
                  "name, positive rpm, positive burst, and failMode (fail_closed|fail_open) are required",
              },
            },
            400,
          ),
        };
      }
      if (routeId) {
        assertValidUuid(routeId, "route");
      }
      return {
        status: 201,
        data: await createRateLimit(
          auth,
          projectId,
          {
            name,
            ...(routeId ? { route_id: routeId } : {}),
            rpm,
            burst,
            fail_mode: failMode,
          },
          mutation,
        ),
      };
    }

    default: {
      const exhaustive: never = action;
      return {
        errorResponse: jsonNoStore(
          {
            error: {
              code: "invalid_action",
              message: `Unsupported action: ${String(exhaustive)}`,
            },
          },
          400,
        ),
      };
    }
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ project: string }> },
) {
  const authResult = requireBffAuth(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  const { project } = await context.params;
  const projectCheck = requireProjectUuid(project);
  if (!projectCheck.ok) {
    return projectCheck.response;
  }

  const kind = request.nextUrl.searchParams.get("kind");
  if (!isResourceKind(kind)) {
    return jsonNoStore(
      {
        error: {
          code: "invalid_resource_kind",
          message: "Requested resource kind is not supported",
        },
      },
      400,
    );
  }

  try {
    const data = await fetchResourceKind(
      authResult.auth,
      projectCheck.projectId,
      kind,
    );
    return jsonNoStore({
      kind,
      projectId: projectCheck.projectId,
      data,
    });
  } catch (error) {
    return bffErrorResponse(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ project: string }> },
) {
  const authResult = requireBffAuth(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  const { project } = await context.params;
  const projectCheck = requireProjectUuid(project);
  if (!projectCheck.ok) {
    return projectCheck.response;
  }

  const mutationResult = await requireMutationContext(request);
  if (!mutationResult.ok) {
    return mutationResult.response;
  }

  const action = mutationResult.body.action;
  if (!isMutationAction(action)) {
    return jsonNoStore(
      {
        error: {
          code: "invalid_action",
          message: "Requested mutation action is not allowlisted",
        },
      },
      400,
    );
  }

  try {
    const result = await dispatchMutation(
      authResult.auth,
      projectCheck.projectId,
      action,
      mutationResult.body,
      mutationResult.mutation,
    );
    if ("errorResponse" in result) {
      return result.errorResponse;
    }
    return jsonNoStore(
      {
        action,
        projectId: projectCheck.projectId,
        data: result.data,
      },
      result.status,
    );
  } catch (error) {
    return bffErrorResponse(error);
  }
}
