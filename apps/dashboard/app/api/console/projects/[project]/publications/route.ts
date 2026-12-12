import { NextRequest } from "next/server";
import {
  bffErrorResponse,
  jsonNoStore,
  requireBffAuth,
  requireMutationContext,
  requireProjectUuid,
} from "../../../../../../lib/bff";
import { publishPublication } from "../../../../../../lib/control-api.mjs";

const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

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

  const digest = mutationResult.body.digest;
  const ttlSeconds = mutationResult.body.ttl_seconds;
  if (
    typeof digest !== "string" ||
    !DIGEST_PATTERN.test(digest) ||
    typeof ttlSeconds !== "number" ||
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > 86400
  ) {
    return jsonNoStore(
      {
        error: {
          code: "invalid_publication_request",
          message:
            "digest (64-char lowercase hex) and ttl_seconds (60-86400) are required",
        },
      },
      400,
    );
  }

  try {
    const result = await publishPublication(
      authResult.auth,
      projectCheck.projectId,
      { digest, ttl_seconds: ttlSeconds },
      mutationResult.mutation,
    );
    return jsonNoStore(result, 200);
  } catch (error) {
    return bffErrorResponse(error);
  }
}
