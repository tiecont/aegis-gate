import { NextRequest } from "next/server";
import {
  bffErrorResponse,
  jsonNoStore,
  requireBffAuth,
  requireProjectUuid,
} from "../../../../../../../lib/bff";
import { previewPublication } from "../../../../../../../lib/control-api.mjs";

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

  try {
    const preview = await previewPublication(
      authResult.auth,
      projectCheck.projectId,
    );
    return jsonNoStore(preview);
  } catch (error) {
    return bffErrorResponse(error);
  }
}
