import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import type { ServiceClient } from "./workora.ts";
import { aiKeyFor, type Entitlement } from "./ai-entitlements.ts";
import {
  CHECK_SCHEMA,
  CHECK_SYSTEM,
  checkPrompt,
  type CheckResult,
  DELIVERY_MODEL,
  type Evidence,
  type EvidenceFile,
  normaliseCheck,
  overallFor,
  readableText,
  rulesCheck,
  summaryFor,
  zipEntries,
  zipEntryData,
} from "./delivery-check.ts";
import { criterionFromSite, deliveryUrl, siteEvidence, siteFailed, type SiteReport, testWebsite } from "./site-test.ts";

// Runs one delivery check for a milestone's latest submission and stores it
// with record_milestone_delivery_check (which also plans the automatic
// payout). Used by ai-delivery-check (someone on the contract asked) and by
// milestone-auto-release (a submission that nobody checked yet).

export const DAILY_CHECKS = 30;
const MAX_TEXT_TOTAL = 40_000;
const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3_500_000;
const MAX_PDF_BYTES = 4_500_000;

type Deliverable = {
  id: string;
  version_number: number;
  message: string;
  file_path: string | null;
  file_name: string | null;
  content_type: string | null;
  size_bytes: number | null;
};

async function inflate(data: Uint8Array, method: number): Promise<Uint8Array | null> {
  if (method === 0) return data;
  if (method !== 8) return null;
  try {
    const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/** What was delivered, as plain evidence (plus raw media for Claude). */
async function gatherEvidence(supabase: ServiceClient, milestone: { title: string; description: string }, deliverable: Deliverable, contractId: string, withChat: boolean) {
  const files: EvidenceFile[] = [];
  const media: { kind: "image" | "pdf"; type: string; data: string }[] = [];
  let textBudget = MAX_TEXT_TOTAL;
  if (deliverable.file_path) {
    const file: EvidenceFile = {
      name: deliverable.file_name || deliverable.file_path.split("/").pop() || "deliverable",
      type: deliverable.content_type || "",
      size: Number(deliverable.size_bytes) || 0,
    };
    const wantsBytes = readableText(file.name, file.type, file.size)
      || (file.type === "application/zip" && file.size <= MAX_ZIP_BYTES)
      || (/^image\/(png|jpeg|webp)$/.test(file.type) && file.size <= MAX_IMAGE_BYTES)
      || (file.type === "application/pdf" && file.size <= MAX_PDF_BYTES);
    if (wantsBytes) {
      const download = await supabase.storage.from("contract-deliverables").download(deliverable.file_path);
      if (!download.error && download.data) {
        const bytes = new Uint8Array(await download.data.arrayBuffer());
        if (readableText(file.name, file.type, file.size)) {
          file.text = decoder.decode(bytes).slice(0, textBudget);
          textBudget -= file.text.length;
        } else if (file.type === "application/zip") {
          const entries = zipEntries(bytes);
          file.entries = entries.map((entry) => entry.name);
          for (const entry of entries) {
            if (textBudget <= 0) break;
            if (!readableText(entry.name, "", entry.size) || entry.size > 60_000) continue;
            const raw = zipEntryData(bytes, entry);
            const data = raw ? await inflate(raw, entry.method) : null;
            if (!data) continue;
            const text = decoder.decode(data).slice(0, Math.min(textBudget, 8000));
            textBudget -= text.length;
            file.text = `${file.text ? `${file.text}\n\n` : ""}--- ${entry.name} ---\n${text}`;
          }
        } else {
          let binary = "";
          for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
          media.push({ kind: file.type === "application/pdf" ? "pdf" : "image", type: file.type, data: btoa(binary) });
        }
      }
    }
    files.push(file);
  }
  let chat: string[] = [];
  if (withChat) {
    const conversations = await supabase.from("conversations").select("id").eq("contract_id", contractId).limit(3);
    const ids = (conversations.data || []).map((row) => row.id);
    if (ids.length) {
      const contract = await supabase.from("contracts").select("client_user_id").eq("id", contractId).maybeSingle();
      const messages = await supabase.from("messages").select("sender_user_id, body, created_at")
        .in("conversation_id", ids).eq("message_type", "text").order("created_at", { ascending: false }).limit(15);
      chat = (messages.data || []).reverse().filter((row) => String(row.body || "").trim())
        .map((row) => `${row.sender_user_id === contract.data?.client_user_id ? "Client" : "Freelancer"}: ${String(row.body).replace(/\s+/g, " ").slice(0, 300)}`);
    }
  }
  const evidence: Evidence = {
    milestoneTitle: milestone.title,
    milestoneDescription: milestone.description || "",
    note: deliverable.message || "",
    versionNumber: deliverable.version_number,
    files,
    chat,
  };
  return { evidence, media };
}

// locked: the client's plan doesn't include AI checks (so the rules ran).
export type CheckRun = { check: Record<string, unknown>; source: "ai" | "rules"; reused: boolean; locked?: Entitlement | null };

/**
 * Checks the latest submission. Returns the stored check for that submission
 * when one exists (unless a rule-based one can now be redone with AI).
 */
export async function runDeliveryCheck(supabase: ServiceClient, milestoneId: string, requestedBy: string | null): Promise<CheckRun> {
  const milestone = await supabase.from("milestones").select("id, contract_id, title, description, status, acceptance_criteria").eq("id", milestoneId).maybeSingle();
  if (milestone.error) throw milestone.error;
  if (!milestone.data) throw new Error("milestone_missing");
  const latest = await supabase.from("deliverables").select("id, version_number, message, file_path, file_name, content_type, size_bytes")
    .eq("milestone_id", milestoneId).order("version_number", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) throw latest.error;
  if (!latest.data) throw new Error("nothing_submitted");
  const deliverable = latest.data as Deliverable;
  // The contract's client pays for AI checks (Pro, Team or trial); otherwise the checklist rules run.
  const contractRow = await supabase.from("contracts").select("client_user_id").eq("id", milestone.data.contract_id).maybeSingle();
  const gate = await aiKeyFor(supabase, contractRow.data?.client_user_id || null);
  const apiKey = contractRow.data?.client_user_id ? gate.apiKey : undefined;

  const existing = await supabase.from("milestone_delivery_checks").select("*").eq("deliverable_id", deliverable.id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (existing.data && !(apiKey && existing.data.source === "rules")) {
    return { check: existing.data, source: existing.data.source, reused: true, locked: gate.locked ? gate.entitlement : null };
  }

  const criteria: string[] = Array.isArray(milestone.data.acceptance_criteria) ? milestone.data.acceptance_criteria : [];
  const { evidence, media } = await gatherEvidence(supabase, milestone.data, deliverable, milestone.data.contract_id, Boolean(apiKey));
  // A live link in the note: GoWorkora visits and tests the site for every plan;
  // Ora's reading of it (with the screenshots) follows the client's plan like the rest.
  const liveUrl = deliveryUrl(deliverable.message);
  let site: SiteReport | null = null;
  if (liveUrl) {
    const tested = await testWebsite(liveUrl, { pagespeedKey: Deno.env.get("PAGESPEED_API_KEY") });
    site = tested.report;
    evidence.site = siteEvidence(tested.report, tested.text);
  }
  const screenshots = site ? [site.screenshots.mobile, site.screenshots.desktop].filter((uri): uri is string => Boolean(uri)) : [];

  let results: CheckResult[] | null = null;
  let summary = "";
  let offTarget = false;
  let source: "ai" | "rules" = "rules";
  let model: string | null = null;
  const owner = requestedBy;
  if (apiKey && criteria.length && owner) {
    const recent = await supabase.from("ai_requests").select("id", { count: "exact", head: true })
      .eq("user_id", owner).eq("feature", "delivery_check").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
    if (!recent.error && (recent.count ?? 0) < DAILY_CHECKS) {
      try {
        const client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 1 });
        const content: Anthropic.Beta.Messages.BetaContentBlockParam[] = [
          ...media.slice(0, 1).map((item) => item.kind === "pdf"
            ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: item.data } }
            : { type: "image" as const, source: { type: "base64" as const, media_type: item.type as "image/png" | "image/jpeg" | "image/webp", data: item.data } }),
          ...screenshots.map((uri) => {
            const [, type, data] = uri.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) || [];
            return { type: "image" as const, source: { type: "base64" as const, media_type: type as "image/png" | "image/jpeg" | "image/webp", data } };
          }).filter((block) => block.source.data),
          { type: "text", text: checkPrompt(criteria, evidence) },
        ];
        const response = await client.beta.messages.create({
          stream: false,
          model: DELIVERY_MODEL,
          max_tokens: 6000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: CHECK_SYSTEM,
          output_config: { effort: "medium", format: { type: "json_schema", schema: CHECK_SCHEMA } },
          messages: [{ role: "user", content }],
        });
        await supabase.from("ai_requests").insert({
          user_id: owner, feature: "delivery_check", contract_id: milestone.data.contract_id, model: response.model || DELIVERY_MODEL,
          status: response.stop_reason === "refusal" ? "refused" : "succeeded",
          input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
        });
        const block = response.content.find((item) => item.type === "text");
        const text = block && "text" in block ? block.text : "";
        if (response.stop_reason === "end_turn" && text) {
          const normalised = normaliseCheck(JSON.parse(text), criteria);
          results = normalised.results;
          summary = normalised.summary;
          offTarget = normalised.offTarget;
          source = "ai";
          model = response.model || DELIVERY_MODEL;
        }
      } catch (error) {
        if (error instanceof Anthropic.APIError) console.error("delivery-check: Claude API error", { status: error.status, requestId: error.requestID });
        else console.error("delivery-check: AI check failed", String(error).slice(0, 200));
        await supabase.from("ai_requests").insert({ user_id: owner, feature: "delivery_check", contract_id: milestone.data.contract_id, model: DELIVERY_MODEL, status: "failed" });
      }
    }
  }
  if (!results) {
    results = criteria.length ? rulesCheck(criteria, evidence) : [];
    // Items the website test answers directly (phones, speed, links…) use its result.
    if (site) results = results.map((item) => ({ ...item, ...(criterionFromSite(item.criterion, site!) || {}) }));
    source = "rules";
  }
  // A failed website test (site down, broken links, placeholder text…) or work that
  // doesn't look like this milestone's needs the client's eyes.
  const overall = (site && siteFailed(site)) || offTarget ? "needs_attention" : overallFor(results);
  if (!criteria.length) summary = site ? "The live site was tested; there is no agreed definition of done to check against." : "There is no agreed definition of done to check against.";
  else if (!summary) summary = summaryFor(results, overall);
  if (site && siteFailed(site) && !/website test/i.test(summary)) summary = `The website test found problems. ${summary}`;

  const saved = await supabase.rpc("record_milestone_delivery_check", {
    p_milestone_id: milestoneId,
    p_deliverable_id: deliverable.id,
    p_results: results,
    p_overall: overall,
    p_summary: summary,
    p_source: source,
    p_model: model,
    p_requested_by: requestedBy,
  });
  if (saved.error) throw saved.error;
  const check = saved.data as Record<string, unknown>;
  if (site) {
    const stored = await supabase.from("milestone_delivery_checks").update({ site_test: site }).eq("id", check.id as string);
    if (stored.error) console.error("delivery-check: website report not saved", stored.error.message);
    else check.site_test = site;
  }
  return { check, source, reused: false, locked: gate.locked ? gate.entitlement : null };
}
