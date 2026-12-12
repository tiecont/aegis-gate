import { NextRequest, NextResponse } from "next/server";
import {
  ControlApiError,
  type ControlAuth,
  type MutationHeaders,
  assertValidUuid,
  getControlApiConfig,
  redactErrorText,
} from "./control-api.mjs";

const SESSION_COOKIE_NAMES = ["__Host-aegis-session", "aegis_session"];
const ALLOWED_FORWARD_COOKIES = new Set([
  "__Host-aegis-session",
  "__Host-aegis-csrf",
  "aegis_session",
  "aegis_csrf",
]);
const MAX_BODY_BYTES = 16384;

function hasControlOrWhitespace(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function bffErrorResponse(error: unknown): NextResponse {
  if (error instanceof ControlApiError) {
    return jsonNoStore(
      {
        error: {
          code: error.code,
          message: redactErrorText(error.message),
        },
      },
      error.status,
    );
  }
  return jsonNoStore(
    {
      error: {
        code: "internal_error",
        message: "Request could not be completed",
      },
    },
    500,
  );
}

/**
 * Extract authenticated session cookie context or return a fail-closed 503/401 response.
 */
export function requireBffAuth(
  request: NextRequest,
): { ok: true; auth: ControlAuth } | { ok: false; response: NextResponse } {
  const config = getControlApiConfig();
  if (!config.configured) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "control_api_unconfigured",
            message: "Control plane API is not configured",
          },
        },
        503,
      ),
    };
  }

  let hasSessionCookie = false;
  for (const name of SESSION_COOKIE_NAMES) {
    const cookieValue = request.cookies.get(name)?.value;
    if (
      typeof cookieValue === "string" &&
      cookieValue.length > 0 &&
      !hasControlOrWhitespace(cookieValue)
    ) {
      hasSessionCookie = true;
      break;
    }
  }

  if (!hasSessionCookie) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "authentication_required",
            message: "Authentication required",
          },
        },
        401,
      ),
    };
  }

  const forwardedCookies: string[] = [];
  for (const cookie of request.cookies.getAll()) {
    if (
      ALLOWED_FORWARD_COOKIES.has(cookie.name) &&
      cookie.value.length > 0 &&
      !hasControlOrWhitespace(cookie.value)
    ) {
      forwardedCookies.push(`${cookie.name}=${cookie.value}`);
    }
  }

  if (forwardedCookies.length === 0) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "authentication_required",
            message: "Authentication required",
          },
        },
        401,
      ),
    };
  }

  return {
    ok: true,
    auth: { cookieHeader: forwardedCookies.join("; ") },
  };
}

export function requireProjectUuid(
  projectParam: string | undefined,
): { ok: true; projectId: string } | { ok: false; response: NextResponse } {
  try {
    const projectId = assertValidUuid(projectParam, "project");
    return { ok: true, projectId };
  } catch (error) {
    return { ok: false, response: bffErrorResponse(error) };
  }
}

export async function requireMutationContext(request: NextRequest): Promise<
  | {
      ok: true;
      mutation: MutationHeaders;
      body: Record<string, unknown>;
    }
  | { ok: false; response: NextResponse }
> {
  const originHeader = request.headers.get("origin");
  const hostHeader = request.headers.get("host");
  if (
    !originHeader ||
    !hostHeader ||
    originHeader.includes(",") ||
    hasControlOrWhitespace(originHeader)
  ) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "origin_denied",
            message: "Valid same-origin header is required",
          },
        },
        403,
      ),
    };
  }

  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "origin_denied",
            message: "Valid same-origin header is required",
          },
        },
        403,
      ),
    };
  }

  if (
    (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") ||
    originUrl.host !== hostHeader
  ) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "origin_denied",
            message: "Cross-origin mutation rejected",
          },
        },
        403,
      ),
    };
  }

  const csrfToken = request.headers.get("x-csrf-token") ?? "";
  if (
    csrfToken.length < 1 ||
    csrfToken.length > 256 ||
    hasControlOrWhitespace(csrfToken)
  ) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "csrf_required",
            message: "Valid X-CSRF-Token header is required",
          },
        },
        403,
      ),
    };
  }

  const idempotencyKey = request.headers.get("idempotency-key") ?? "";
  if (
    idempotencyKey.length < 8 ||
    idempotencyKey.length > 128 ||
    hasControlOrWhitespace(idempotencyKey)
  ) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "idempotency_key_required",
            message: "Idempotency-Key header (8-128 chars) is required",
          },
        },
        400,
      ),
    };
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "invalid_content_type",
            message: "Content-Type must be application/json",
          },
        },
        400,
      ),
    };
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "invalid_body",
            message: "Request body could not be read",
          },
        },
        400,
      ),
    };
  }

  if (
    rawText.length === 0 ||
    Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES
  ) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "invalid_body_size",
            message: "Request payload is empty or exceeds size limit",
          },
        },
        400,
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "invalid_json",
            message: "Request payload must be valid JSON",
          },
        },
        400,
      ),
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          error: {
            code: "invalid_json",
            message: "Request payload must be a JSON object",
          },
        },
        400,
      ),
    };
  }

  return {
    ok: true,
    mutation: {
      origin: originUrl.origin,
      csrfToken,
      idempotencyKey,
    },
    body: parsed as Record<string, unknown>,
  };
}
