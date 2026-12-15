import {
  authenticatedUser,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requestIdempotencyKey,
  requirePost,
  requireProfileRole,
  serviceClient,
} from "../_shared/workora.ts";
import { releaseApprovedMilestone } from "../_shared/milestone-release.ts";

// The client releases an approved milestone. The release itself (database
// transaction, Stripe transfer, ledger) lives in _shared/milestone-release.ts
// so automatic payouts use exactly the same path.

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  try {
    requirePost(request);
    const body = await parseJson<{ milestoneId?: string; idempotencyKey?: string }>(request);
    if (typeof body.milestoneId !== "string") throw new PublicError("Choose an approved milestone.", 400, "milestone_required");
    const user = await authenticatedUser(request, supabase);
    await requireProfileRole(supabase, user, ["client"]);
    const result = await releaseApprovedMilestone(
      supabase,
      user.id,
      body.milestoneId,
      requestIdempotencyKey(body.idempotencyKey, `release:${user.id}:${body.milestoneId}`),
    );
    return jsonResponse(request, { ...result, testMode: true });
  } catch (error) {
    return publicFailure(request, error);
  }
});
