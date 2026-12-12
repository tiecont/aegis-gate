import { NextRequest } from "next/server";
import {
  bffErrorResponse,
  jsonNoStore,
  requireBffAuth,
} from "../../../../lib/bff";
import {
  assertValidUuid,
  getConsoleOverview,
} from "../../../../lib/control-api.mjs";

export async function GET(request: NextRequest) {
  const authResult = requireBffAuth(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const projectParam = request.nextUrl.searchParams.get("project");
    if (projectParam !== null && projectParam !== "") {
      assertValidUuid(projectParam, "project");
    }
    const overview = await getConsoleOverview(
      authResult.auth,
      projectParam ?? undefined,
    );
    return jsonNoStore(overview);
  } catch (error) {
    return bffErrorResponse(error);
  }
}
