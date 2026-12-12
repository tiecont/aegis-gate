import { cookies } from "next/headers";
import {
  ControlApiError,
  type OverviewResponse,
  getConsoleOverview,
  getControlApiConfig,
  isValidUuid,
} from "./control-api.mjs";

export interface ConsoleServerState {
  configured: boolean;
  authenticated: boolean;
  overview: OverviewResponse | null;
  errorCode: string | null;
}

const ALLOWED_COOKIE_NAMES = new Set([
  "__Host-aegis-session",
  "__Host-aegis-csrf",
  "aegis_session",
  "aegis_csrf",
]);

export async function loadConsoleServerState(
  requestedProjectId?: string,
): Promise<ConsoleServerState> {
  const config = getControlApiConfig();
  if (!config.configured) {
    return {
      configured: false,
      authenticated: false,
      overview: null,
      errorCode: null,
    };
  }

  const cookieStore = await cookies();
  const sessionValue =
    cookieStore.get("__Host-aegis-session")?.value ??
    cookieStore.get("aegis_session")?.value ??
    "";

  if (!sessionValue) {
    return {
      configured: true,
      authenticated: false,
      overview: null,
      errorCode: null,
    };
  }

  const cookiePairs: string[] = [];
  for (const item of cookieStore.getAll()) {
    if (ALLOWED_COOKIE_NAMES.has(item.name) && item.value.length > 0) {
      cookiePairs.push(`${item.name}=${item.value}`);
    }
  }

  if (cookiePairs.length === 0) {
    return {
      configured: true,
      authenticated: false,
      overview: null,
      errorCode: null,
    };
  }

  const validProject =
    requestedProjectId && isValidUuid(requestedProjectId)
      ? requestedProjectId
      : undefined;

  try {
    const overview = await getConsoleOverview(
      { cookieHeader: cookiePairs.join("; ") },
      validProject,
    );
    return {
      configured: true,
      authenticated: true,
      overview,
      errorCode: null,
    };
  } catch (error) {
    if (error instanceof ControlApiError) {
      if (error.status === 401) {
        return {
          configured: true,
          authenticated: false,
          overview: null,
          errorCode: "authentication_required",
        };
      }
      return {
        configured: true,
        authenticated: true,
        overview: null,
        errorCode: error.code,
      };
    }
    return {
      configured: true,
      authenticated: true,
      overview: null,
      errorCode: "control_api_error",
    };
  }
}
