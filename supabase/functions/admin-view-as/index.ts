// Starts and ends an administrator's read-only "view as user" session.
//
// start: the caller's own token runs admin_view_as_prepare (permission
//   users.view_as, recent authenticator code, reason, target checks, audit).
//   A session for the target is then minted with the Auth admin API: a magic
//   link token is generated and verified here, so no email is ever sent. The
//   session id is recorded and capped at 30 minutes by admin_view_as_activate.
// end: called with either the view session's token or the administrator's
//   token. The view is closed, its auth session (and refresh token) deleted,
//   and an audit entry written.
//
// Read-only is enforced by the database triggers and the pre-request hook,
// not by this function. See supabase/migrations/*_admin_view_as.sql.
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  requireMfaSession,
  requirePost,
  serviceClient,
  verifiedTokenClaim,
} from "../_shared/workora.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = { action?: unknown; targetUserId?: unknown; reason?: unknown; viewId?: unknown; endReason?: unknown };

function requiredEnv(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

function bearerToken(request: Request) {
  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
  if (!token) throw new PublicError("Authentication is required.", 401, "authentication_required");
  return token;
}

function publicClient(token?: string) {
  const key = Deno.env.get("SUPABASE_ANON_KEY")?.trim() || requiredEnv("SUPABASE_PUBLISHABLE_KEY");
  return createClient(requiredEnv("SUPABASE_URL"), key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });
}

// Database rule errors are written for administrators; anything else is hidden.
function databaseFailure(error: { code?: string; message?: string } | null): never {
  const code = String(error?.code || "");
  const message = String(error?.message || "").replace(/\s+/g, " ").trim();
  if (code === "42501" && /mfa|authenticator/i.test(message)) {
    throw new PublicError("Verify a current authenticator code before viewing an account.", 403, "mfa_required");
  }
  if (["22023", "23514", "42501", "P0002"].includes(code) && message && message.length <= 200 && !/[<>]/.test(message)) {
    throw new PublicError(/[.!?]$/.test(message) ? message : `${message}.`, code === "P0002" ? 404 : 403, "view_as_refused");
  }
  throw new PublicError("The account view could not be started. Try again.", 500, "view_as_failed");
}

async function startView(request: Request, body: Body) {
  const token = bearerToken(request);
  const service = serviceClient();
  const caller = await service.auth.getUser(token);
  if (caller.error || !caller.data.user) throw new PublicError("Your session has expired. Log in and try again.", 401, "invalid_session");
  requireMfaSession(request);

  const targetUserId = typeof body.targetUserId === "string" ? body.targetUserId.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!UUID.test(targetUserId)) throw new PublicError("Choose an account to view.", 400, "invalid_target");
  if (reason.length < 10 || reason.length > 1000) {
    throw new PublicError("Explain why you need to view this account (at least 10 characters).", 400, "invalid_reason");
  }

  // Permission, recent MFA, target rules and the audit entry live in the database.
  const prepared = await publicClient(token).rpc("admin_view_as_prepare", {
    p_target_user_id: targetUserId,
    p_reason: reason,
  });
  if (prepared.error || !prepared.data) databaseFailure(prepared.error);
  const view = prepared.data as {
    view_id: string; target_email: string; target_name: string; target_role: string; target_user_id: string;
  };

  try {
    const link = await service.auth.admin.generateLink({ type: "magiclink", email: view.target_email });
    const tokenHash = link.data?.properties?.hashed_token;
    if (link.error || !tokenHash) throw new Error("link_failed");
    const verified = await publicClient().auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
    const session = verified.data?.session;
    if (verified.error || !session || session.user?.id !== view.target_user_id) throw new Error("verify_failed");
    const sessionId = verifiedTokenClaim(session.access_token, "session_id");
    if (!UUID.test(sessionId)) throw new Error("session_claim_missing");

    const activated = await service.rpc("admin_view_as_activate", { p_view_id: view.view_id, p_auth_session_id: sessionId });
    if (activated.error || !activated.data) {
      await service.rpc("admin_view_as_close", { p_view_id: view.view_id, p_caller_user_id: null, p_caller_session_id: sessionId, p_end_reason: "failed" });
      throw new Error("activate_failed");
    }
    const { expires_at: expiresAt } = activated.data as { expires_at: string };
    return jsonResponse(request, {
      viewId: view.view_id,
      expiresAt,
      target: { id: view.target_user_id, name: view.target_name, role: view.target_role },
      session: {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      },
    });
  } catch (error) {
    if (error instanceof PublicError) throw error;
    await service.rpc("admin_view_as_close", {
      p_view_id: view.view_id, p_caller_user_id: null, p_caller_session_id: null, p_end_reason: "failed",
    });
    console.error("GoWorkora view-as start failed", { step: error instanceof Error ? error.message : "unknown" });
    throw new PublicError("The account view could not be started. Try again.", 500, "view_as_failed");
  }
}

async function endView(request: Request, body: Body) {
  const token = bearerToken(request);
  const viewId = typeof body.viewId === "string" ? body.viewId.trim() : "";
  if (!UUID.test(viewId)) throw new PublicError("The account view is unknown.", 400, "invalid_view");
  const service = serviceClient();
  const caller = await service.auth.getUser(token);
  // An already ended or expired view session cannot authenticate; the browser
  // then retries with the restored administrator token.
  if (caller.error || !caller.data.user) throw new PublicError("Your session has expired. Log in and try again.", 401, "invalid_session");
  const sessionId = verifiedTokenClaim(token, "session_id");
  const closed = await service.rpc("admin_view_as_close", {
    p_view_id: viewId,
    p_caller_user_id: caller.data.user.id,
    p_caller_session_id: UUID.test(sessionId) ? sessionId : null,
    p_end_reason: body.endReason === "expired" ? "expired" : "exit",
  });
  if (closed.error) databaseFailure(closed.error);
  return jsonResponse(request, { ended: true, ...(closed.data as Record<string, unknown>) });
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  try {
    requirePost(request);
    const body = await parseJson<Body>(request);
    if (body.action === "start") return await startView(request, body);
    if (body.action === "end") return await endView(request, body);
    throw new PublicError("Unknown action.", 400, "unknown_action");
  } catch (error) {
    if (error instanceof PublicError) {
      return jsonResponse(request, { error: error.code, message: error.message }, error.status);
    }
    console.error("GoWorkora view-as function failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return jsonResponse(request, { error: "view_as_failed", message: "The account view service could not complete this request." }, 500);
  }
});
