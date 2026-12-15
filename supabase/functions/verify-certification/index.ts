import {
  authenticatedUser,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requirePost,
  serviceClient,
  type ServiceClient,
} from "../_shared/workora.ts";
import {
  credlyBadgeClassUrl,
  decide,
  type Decision,
  fetchAllowed,
  type IssuerFacts,
  type IssuerJson,
  issuerRequests,
  LinkError,
  type ParsedCredential,
  parseAccredible,
  parseCoursera,
  parseCredentialUrl,
  parseCredly,
  parseMicrosoftLearn,
  PROVIDER_LABELS,
} from "./providers.ts";

// Checks a credential link a freelancer pasted against the issuer's public data
// and stores the result with the service role. Input: { credentialUrl } to add
// a certification, or { certificationId } to check a saved one again.
//
// - verified: the issuer confirms the credential and it belongs to this
//   freelancer (Credly hashed email, or the earner name loosely matches the
//   profile name). Shown on the public profile.
// - unverified: the issuer could not be reached right now. Saved for the
//   owner only, with a "Check again" option.
// - failed: not found, revoked, private, or issued to someone else. A new link
//   is not saved (the reason is returned); a saved one is hidden from the
//   public profile with the reason.

const FETCH_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PER_FREELANCER = 25;
const HOURLY_CHECK_LIMIT = 20;
const USER_AGENT = "GoWorkoraCredentialCheck/1.0 (+https://goworkora.com)";

class IssuerUnavailable extends Error {}
class IssuerNotFound extends Error {}

type IssuerResponse = { status: number; text: string };

async function readCapped(response: Response) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_RESPONSE_BYTES) throw new IssuerUnavailable("response too large");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new IssuerUnavailable("response too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// Fetches one allow-listed issuer URL. Redirects are followed only to the same
// allow-listed host, at most twice.
async function issuerFetch(rawUrl: string, accept: string): Promise<IssuerResponse> {
  let target = rawUrl;
  for (let hop = 0; hop < 3; hop += 1) {
    if (!fetchAllowed(target)) throw new IssuerUnavailable("host not allowed");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(target, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "Accept": accept, "User-Agent": USER_AGENT, "Accept-Language": "en" },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) throw new IssuerUnavailable("redirect without location");
        const next = new URL(location, target);
        if (next.hostname !== new URL(target).hostname) throw new IssuerNotFound("redirected away");
        target = next.href;
        continue;
      }
      const text = await readCapped(response);
      return { status: response.status, text };
    } catch (error) {
      if (error instanceof IssuerUnavailable || error instanceof IssuerNotFound) throw error;
      throw new IssuerUnavailable(error instanceof Error ? error.name : "fetch failed");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new IssuerUnavailable("too many redirects");
}

function expectOk(response: IssuerResponse) {
  if (response.status === 404 || response.status === 410 || response.status === 401 || response.status === 403) {
    throw new IssuerNotFound(String(response.status));
  }
  if (response.status < 200 || response.status >= 300) throw new IssuerUnavailable(String(response.status));
  return response;
}

function json(response: IssuerResponse) {
  try {
    return JSON.parse(response.text);
  } catch {
    throw new IssuerUnavailable("invalid json");
  }
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function issuerFacts(parsed: ParsedCredential): Promise<IssuerFacts> {
  const requests = issuerRequests(parsed);
  if (parsed.provider === "credly") {
    const assertion = json(expectOk(await issuerFetch(requests.assertion!, "application/json")));
    const classUrl = credlyBadgeClassUrl(assertion);
    if (!classUrl) throw new IssuerUnavailable("badge class missing");
    const [badgeClass, page] = await Promise.all([
      issuerFetch(classUrl, "application/json").then((response) => json(expectOk(response))),
      // The page only adds the earner name; a failure here is not fatal.
      issuerFetch(requests.page!, "text/html").then((response) => response.status === 200 ? response.text : null).catch(() => null),
    ]);
    return parseCredly(assertion, badgeClass, page);
  }
  if (parsed.provider === "microsoft_learn") {
    const credential = json(expectOk(await issuerFetch(requests.credential!, "application/json")));
    let profile: unknown = null;
    for (const url of [requests.profile, requests.profileFallback]) {
      if (!url) continue;
      const response = await issuerFetch(url, "application/json");
      if (response.status === 200) {
        const candidate = json(response);
        if (candidate?.userId === credential?.userId) {
          profile = candidate;
          break;
        }
      } else if (response.status !== 404) {
        expectOk(response);
      }
    }
    return parseMicrosoftLearn(credential, profile);
  }
  if (parsed.provider === "accredible") {
    return parseAccredible(json(expectOk(await issuerFetch(requests.credential!, "application/json"))));
  }
  const page = expectOk(await issuerFetch(requests.page!, "text/html"));
  return parseCoursera(page.text);
}

type Outcome =
  | { kind: "decided"; decision: Decision; facts: IssuerFacts }
  | { kind: "unavailable"; reason: string };

async function verify(parsed: ParsedCredential, names: string[], email: string): Promise<Outcome> {
  const label = PROVIDER_LABELS[parsed.provider];
  try {
    const facts = await issuerFacts(parsed);
    let emailMatches = false;
    if (facts.recipientHash?.algorithm === "sha256" && email) {
      emailMatches = (await sha256Hex(email.trim().toLowerCase() + facts.recipientHash.salt)) === facts.recipientHash.hash;
    }
    return { kind: "decided", decision: decide(facts, names, emailMatches), facts };
  } catch (error) {
    if (error instanceof IssuerNotFound) {
      return {
        kind: "decided",
        facts: { title: null, issuer: null, issuedOn: null, expiresOn: null, earnerName: null },
        decision: { status: "failed", reason: `${label} couldn’t find this credential, or it isn’t public.`, matchedBy: null },
      };
    }
    if (error instanceof LinkError) {
      return {
        kind: "decided",
        facts: { title: null, issuer: null, issuedOn: null, expiresOn: null, earnerName: null },
        decision: { status: "failed", reason: error.message, matchedBy: null },
      };
    }
    console.error("verify-certification: issuer unavailable", { provider: parsed.provider, reason: error instanceof Error ? error.message : "unknown" });
    return { kind: "unavailable", reason: `We couldn’t reach ${label} just now. We’ll keep the link private until it’s checked — try “Check again” in a few minutes.` };
  }
}

const PUBLIC_COLUMNS = "id, provider, credential_url, title, issuer, issued_on, expires_on, verification_status, verified_at, verification_detail, display_order";

function present(row: Record<string, IssuerJson>) {
  const detail = row.verification_detail || {};
  return {
    id: row.id,
    provider: row.provider,
    credential_url: row.credential_url,
    title: row.title,
    issuer: row.issuer,
    issued_on: row.issued_on,
    expires_on: row.expires_on,
    verification_status: row.verification_status,
    verified_at: row.verified_at,
    reason: detail.reason ?? null,
    earner_name: detail.earner_name ?? null,
    checked_at: detail.checked_at ?? null,
    display_order: row.display_order,
  };
}

async function freelancerFor(supabase: ServiceClient, userId: string) {
  const { data, error } = await supabase.from("profiles")
    .select("role, account_status, full_name, display_name, first_name, last_name").eq("id", userId).maybeSingle();
  if (error) throw error;
  if (!data || data.role !== "freelancer" || data.account_status !== "active") {
    throw new PublicError("Only active freelancer accounts can add certifications.", 403, "role_not_allowed");
  }
  const names = [data.full_name, data.display_name, `${data.first_name || ""} ${data.last_name || ""}`]
    .map((value) => String(value || "").trim()).filter(Boolean);
  return [...new Set(names)];
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  try {
    requirePost(request);
    const body = await parseJson<{ credentialUrl?: unknown; certificationId?: unknown }>(request);
    const user = await authenticatedUser(request, supabase);
    const names = await freelancerFor(supabase, user.id);

    const recent = await supabase.from("freelancer_certification_checks").select("id", { count: "exact", head: true })
      .eq("freelancer_user_id", user.id).gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
    if (recent.error) throw recent.error;
    if ((recent.count ?? 0) >= HOURLY_CHECK_LIMIT) {
      throw new PublicError("You’ve checked a lot of certifications in the last hour. Try again later.", 429, "too_many_checks");
    }

    let existing: Record<string, IssuerJson> | null = null;
    let parsed: ParsedCredential;
    if (body.certificationId !== undefined) {
      if (typeof body.certificationId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.certificationId)) {
        throw new PublicError("Choose a certification to check.", 400, "certification_required");
      }
      const found = await supabase.from("freelancer_certifications").select(PUBLIC_COLUMNS)
        .eq("id", body.certificationId).eq("freelancer_user_id", user.id).maybeSingle();
      if (found.error) throw found.error;
      if (!found.data) throw new PublicError("Certification not found.", 404, "certification_not_found");
      existing = found.data;
      try {
        parsed = parseCredentialUrl(found.data.credential_url);
      } catch (error) {
        throw new PublicError(error instanceof Error ? error.message : "This link can’t be checked.", 422, "unsupported_link");
      }
    } else {
      try {
        parsed = parseCredentialUrl(body.credentialUrl);
      } catch (error) {
        if (error instanceof LinkError) throw new PublicError(error.message, 422, "unsupported_link");
        throw error;
      }
      const same = await supabase.from("freelancer_certifications").select(PUBLIC_COLUMNS)
        .eq("freelancer_user_id", user.id).eq("credential_url", parsed.canonicalUrl).maybeSingle();
      if (same.error) throw same.error;
      existing = same.data;
      if (!existing) {
        const count = await supabase.from("freelancer_certifications").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id);
        if (count.error) throw count.error;
        if ((count.count ?? 0) >= MAX_PER_FREELANCER) {
          throw new PublicError("You can show up to 25 certifications. Remove one before adding another.", 409, "certification_limit");
        }
      }
    }

    const outcome = await verify(parsed, names, user.email || "");
    let decision: Decision | null = outcome.kind === "decided" ? outcome.decision : null;
    if (decision?.status === "verified") {
      const taken = await supabase.from("freelancer_certifications").select("id")
        .eq("credential_url", parsed.canonicalUrl).eq("verification_status", "verified").neq("freelancer_user_id", user.id).limit(1);
      if (taken.error) throw taken.error;
      if (taken.data?.length) {
        decision = { status: "failed", reason: "This credential is already verified on another GoWorkora account.", matchedBy: null };
      }
    }
    const checkedAt = new Date().toISOString();
    await supabase.from("freelancer_certification_checks").insert({
      freelancer_user_id: user.id,
      provider: parsed.provider,
      outcome: decision ? (decision.status === "failed" && !existing ? "rejected" : decision.status) : "unverified",
    });

    // A new link that fails is not saved: the freelancer sees why and can fix it.
    // The check itself succeeded, so this is a 200 with status "failed".
    if (!existing && decision?.status === "failed") {
      return jsonResponse(request, { status: "failed", reason: decision.reason, provider: parsed.provider, certification: null });
    }

    const facts = outcome.kind === "decided" ? outcome.facts : null;
    const detail = {
      reason: decision ? decision.reason : (outcome as { reason: string }).reason,
      earner_name: facts?.earnerName ?? existing?.verification_detail?.earner_name ?? null,
      matched_by: decision?.matchedBy ?? existing?.verification_detail?.matched_by ?? null,
      checked_at: checkedAt,
    };
    const issuerFields = facts && facts.title ? {
      title: facts.title,
      issuer: facts.issuer,
      issued_on: facts.issuedOn,
      expires_on: facts.expiresOn && facts.issuedOn && facts.expiresOn < facts.issuedOn ? null : facts.expiresOn,
    } : {};

    let row: Record<string, IssuerJson>;
    if (existing) {
      const keepVerified = !decision && existing.verification_status === "verified";
      const status = decision ? decision.status : keepVerified ? "verified" : "unverified";
      const update = await supabase.from("freelancer_certifications").update({
        ...issuerFields,
        verification_status: status,
        verified_at: status === "verified" ? (decision ? checkedAt : existing.verified_at) : null,
        verification_detail: keepVerified ? { ...detail, reason: null, last_check_error: detail.reason } : detail,
      }).eq("id", existing.id).eq("freelancer_user_id", user.id).select(PUBLIC_COLUMNS).single();
      if (update.error) throw update.error;
      row = update.data;
    } else {
      const last = await supabase.from("freelancer_certifications").select("display_order")
        .eq("freelancer_user_id", user.id).order("display_order", { ascending: false }).limit(1);
      if (last.error) throw last.error;
      const insert = await supabase.from("freelancer_certifications").insert({
        freelancer_user_id: user.id,
        provider: parsed.provider,
        credential_url: parsed.canonicalUrl,
        ...issuerFields,
        verification_status: decision?.status === "verified" ? "verified" : "unverified",
        verified_at: decision?.status === "verified" ? checkedAt : null,
        verification_detail: detail,
        display_order: Math.min(1000, Number(last.data?.[0]?.display_order ?? -1) + 1),
      }).select(PUBLIC_COLUMNS).single();
      if (insert.error) {
        if (insert.error.code === "23505") throw new PublicError("This credential is already on a GoWorkora profile.", 409, "certification_duplicate");
        if (insert.error.code === "23514" && /25 certifications/.test(insert.error.message)) {
          throw new PublicError("You can show up to 25 certifications. Remove one before adding another.", 409, "certification_limit");
        }
        throw insert.error;
      }
      row = insert.data;
    }
    return jsonResponse(request, { status: row.verification_status, certification: present(row) });
  } catch (error) {
    return publicFailure(request, error);
  }
});
