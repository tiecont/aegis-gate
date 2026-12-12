import { NextRequest } from "next/server";
import {
  bffErrorResponse,
  jsonNoStore,
  requireBffAuth,
  requireMutationContext,
  requireProjectUuid,
} from "../../../../../../../lib/bff";
import { rollbackPublication } from "../../../../../../../lib/control-api.mjs";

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

  const generation = mutationResult.body.generation;
  const ttlSeconds = mutationResult.body.ttl_seconds;
  if (
    typeof generation !== "number" ||
    !Number.isInteger(generation) ||
    generation < 1 ||
    generation > 9007199254740991 ||
    typeof ttlSeconds !== "number" ||
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > 86400
  ) {
    return jsonNoStore(
      {
        error: {
          code: "invalid_rollback_request",
          message:
            "positive integer generation and ttl_seconds (60-86400) are required",
        },
      },
      400,
    );
  }

  try {
    const result = await rollbackPublication(
      authResult.auth,
      projectCheck.projectId,
      { generation, ttl_seconds: ttlSeconds },
      mutationResult.mutation,
    );
    return jsonNoStore(result, 200);
  } catch (error) {
    return bffErrorResponse(error);
  }
}
