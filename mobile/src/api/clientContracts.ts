// Client contract workspace — the same tables, RPCs and edge functions as the
// website's features/contracts/experience.js (renderList, renderWorkspace,
// bindWorkspace). Stripe funding and release call the same edge functions;
// a returned checkout URL opens in the in-app browser.

import { randomUUID } from "expo-crypto";

import { mappedError, unwrapWith } from "@/features/client/apiError";
import { safeContractError, type ContractRow, type MilestoneRow } from "@/features/client/contracts/contractRules";
import {
  clearPaymentIdempotencyKey,
  isStripeTestMode,
  paymentCopy,
  paymentActionError,
  paymentIdempotencyKey,
  safeStripeNavigationUrl,
  type PaymentCopy,
} from "@/features/client/payments/paymentRules";
import { env } from "@/config/env";
import { supabase } from "@/lib/supabase";

export const clientContractKeys = {
  list: (userId: string) => ["client-contracts", userId, "list"] as const,
  detail: (userId: string, id: string) => ["client-contracts", userId, "detail", id] as const,
  paymentMode: () => ["client-contracts", "payment-mode"] as const,
};

export type ContractSummary = { client_name?: string; freelancer_name?: string; company_name?: string; job_title?: string; job_slug?: string };

export type ContractListItem = { contract: ContractRow; info: ContractSummary; milestoneCount: number };

export async function listContracts(): Promise<ContractListItem[]> {
  const rows = (unwrapWith(await supabase.from("contracts").select("*").order("updated_at", { ascending: false }), safeContractError) as ContractRow[]) || [];
  const summaries = await Promise.all(rows.map((contract) => supabase.rpc("contract_workspace_summary", { p_contract_id: contract.id })));
  const ids = rows.map((item) => item.id);
  const milestones = ids.length ? ((await supabase.from("milestones").select("contract_id").in("contract_id", ids)).data as { contract_id: string }[]) || [] : [];
  const counts = milestones.reduce<Record<string, number>>((result, item) => ({ ...result, [item.contract_id]: (result[item.contract_id] || 0) + 1 }), {});
  return rows.map((contract, index) => ({
    contract,
    info: asSummary(summaries[index]?.data),
    milestoneCount: counts[contract.id] || 0,
  }));
}

function asSummary(value: unknown): ContractSummary {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as ContractSummary) : {};
}

export type Deliverable = { id: string; milestone_id: string; version_number: number; message: string | null; file_name: string | null; created_at: string; url?: string | null };
export type ContractEvent = { id: string; event_type: string; to_status: string | null; created_at: string; metadata: { reason?: string } | null };

export type ContractWorkspace = {
  contract: ContractRow;
  info: ContractSummary;
  milestones: MilestoneRow[];
  deliverables: Deliverable[];
  events: ContractEvent[];
};

export async function loadContractWorkspace(contractId: string): Promise<ContractWorkspace | null> {
  const [contractResult, summaryResult, milestoneResult, eventResult] = await Promise.all([
    supabase.from("contracts").select("*").eq("id", contractId).maybeSingle(),
    supabase.rpc("contract_workspace_summary", { p_contract_id: contractId }),
    supabase.from("milestones").select("*").eq("contract_id", contractId).order("sequence"),
    supabase.from("contract_events").select("*").eq("contract_id", contractId).order("created_at", { ascending: false }),
  ]);
  if (contractResult.error || !contractResult.data) return null;
  const milestones = (milestoneResult.data as MilestoneRow[]) || [];
  const ids = milestones.map((item) => item.id);
  const rows = ids.length ? ((await supabase.from("deliverables").select("*").in("milestone_id", ids).order("version_number", { ascending: false })).data as (Deliverable & { file_path?: string | null })[]) || [] : [];
  const deliverables = await Promise.all(
    rows.map(async (item) => {
      if (!item.file_path) return item;
      const signed = await supabase.storage.from("contract-deliverables").createSignedUrl(item.file_path, 600);
      return { ...item, url: signed.data?.signedUrl ?? null };
    }),
  );
  return {
    contract: contractResult.data as ContractRow,
    info: asSummary(summaryResult.data),
    milestones,
    deliverables,
    events: (eventResult.data as ContractEvent[]) || [],
  };
}

export async function saveMilestone({
  contractId,
  milestoneId,
  title,
  description,
  amountMinor,
  dueAt,
}: {
  contractId: string;
  milestoneId: string | null;
  title: string;
  description: string;
  amountMinor: number;
  dueAt: string | null;
}): Promise<void> {
  const result = milestoneId
    ? await supabase.rpc("update_draft_milestone", { p_milestone_id: milestoneId, p_title: title, p_description: description, p_amount_minor: amountMinor, p_due_at: dueAt })
    : await supabase.rpc("create_contract_milestone", { p_contract_id: contractId, p_title: title, p_description: description, p_amount_minor: amountMinor, p_due_at: dueAt });
  if (result.error) throw mappedError(result.error, safeContractError);
}

export async function changeMilestoneState(milestoneId: string, nextStatus: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("change_milestone_state", { p_milestone_id: milestoneId, p_new_status: nextStatus, p_reason: reason || null });
  if (error) throw mappedError(error, safeContractError);
}

export async function reorderDraftMilestones(contractId: string, ids: string[]): Promise<void> {
  const { error } = await supabase.rpc("reorder_draft_milestones", { p_contract_id: contractId, p_milestone_ids: ids });
  if (error) throw mappedError(error, safeContractError);
}

export async function changeContractState(contractId: string, nextStatus: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("change_contract_state", { p_contract_id: contractId, p_new_status: nextStatus, p_reason: reason || null });
  if (error) throw mappedError(error, safeContractError);
}

export async function updateContractDeadline(contractId: string, deadlineIso: string | null): Promise<void> {
  const { error } = await supabase.rpc("update_contract_deadline", { p_contract_id: contractId, p_deadline_at: deadlineIso });
  if (error) throw mappedError(error, safeContractError);
}

export async function startContractConversation(contractId: string): Promise<string | null> {
  return (unwrapWith(await supabase.rpc("start_contract_conversation", { p_contract_id: contractId }), safeContractError) as string | null) ?? null;
}

/** loadPaymentMode: get_client_feature_flags + environment (production build = live wording when the flag is on). */
export async function loadPaymentMode(): Promise<PaymentCopy> {
  const result = await supabase.rpc("get_client_feature_flags");
  const flags = result.error || !result.data || typeof result.data !== "object" ? {} : (result.data as Record<string, unknown>);
  const environment = /^https:\/\/(www\.)?goworkora\.com/i.test(env.websiteUrl) ? "production" : "development";
  return paymentCopy(isStripeTestMode(flags, environment));
}

export type PaymentAction = "fund" | "release" | "refund";

export type PaymentResult = { kind: "checkout"; url: string } | { kind: "done" };

/** stripe-fund-milestone / stripe-release-milestone / stripe-refund-milestone (same body as the website). */
export async function invokeMilestonePayment(action: PaymentAction, milestoneId: string): Promise<PaymentResult> {
  const name = action === "fund" ? "stripe-fund-milestone" : action === "release" ? "stripe-release-milestone" : "stripe-refund-milestone";
  const result = await supabase.functions.invoke(name, { body: { milestoneId, idempotencyKey: paymentIdempotencyKey(action, milestoneId, randomUUID) } });
  if (result.error) throw mappedError(result.error, paymentActionError);
  const data = (result.data ?? {}) as { checkoutUrl?: unknown };
  const checkoutUrl = safeStripeNavigationUrl(data.checkoutUrl);
  if (checkoutUrl) return { kind: "checkout", url: checkoutUrl };
  if (data.checkoutUrl) throw mappedError("unsafe", () => "Stripe returned an unsafe checkout destination. Please try again.");
  clearPaymentIdempotencyKey(action, milestoneId);
  return { kind: "done" };
}
