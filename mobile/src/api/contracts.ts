// Freelancer contract workspace — the same tables, storage bucket and RPCs as
// the website's features/contracts/experience.js (renderList,
// renderWorkspace, bindWorkspace) and the work diary in
// features/freelancer/workspace.js.

import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";

import {
  deliverablePath,
  type ContractEventRow,
  type ContractRow,
  type ContractSummary,
  type DeliverableRow,
  type MilestoneRow,
  type PickedFile,
  type WorkDiaryEntry,
} from "@/features/freelancer/contracts";
import { supabase } from "@/lib/supabase";

import { ApiError, safeContractError, safeReportsError, unwrap } from "./errors";

const summaryOf = (value: unknown): ContractSummary => (value && typeof value === "object" && !Array.isArray(value) ? (value as ContractSummary) : {});

export type ContractListItem = { contract: ContractRow; summary: ContractSummary; milestoneCount: number };

/** renderList: contracts the member participates in (RLS), their summaries and milestone counts. */
export async function listContracts(): Promise<ContractListItem[]> {
  const rows = (unwrap(await supabase.from("contracts").select("*").order("updated_at", { ascending: false }), undefined, safeContractError) ??
    []) as ContractRow[];
  const summaries = await Promise.all(rows.map((contract) => supabase.rpc("contract_workspace_summary", { p_contract_id: contract.id })));
  const ids = rows.map((item) => item.id);
  const milestones = ids.length ? (((await supabase.from("milestones").select("contract_id").in("contract_id", ids)).data ?? []) as { contract_id: string }[]) : [];
  const counts = milestones.reduce<Record<string, number>>((result, item) => ({ ...result, [item.contract_id]: (result[item.contract_id] || 0) + 1 }), {});
  return rows.map((contract, index) => ({ contract, summary: summaryOf(summaries[index]?.data), milestoneCount: counts[contract.id] || 0 }));
}

export type ContractWorkspace = {
  contract: ContractRow;
  summary: ContractSummary;
  milestones: MilestoneRow[];
  deliverables: DeliverableRow[];
  events: ContractEventRow[];
  diary: WorkDiaryEntry[];
};

/** renderWorkspace: contract, milestones, signed deliverable links (10 min) and activity. */
export async function loadContractWorkspace(userId: string, contractId: string): Promise<ContractWorkspace | null> {
  const [contractResult, summaryResult, milestoneResult, eventResult] = await Promise.all([
    supabase.from("contracts").select("*").eq("id", contractId).maybeSingle(),
    supabase.rpc("contract_workspace_summary", { p_contract_id: contractId }),
    supabase.from("milestones").select("*").eq("contract_id", contractId).order("sequence"),
    supabase.from("contract_events").select("*").eq("contract_id", contractId).order("created_at", { ascending: false }),
  ]);
  if (contractResult.error || !contractResult.data) return null;
  const contract = contractResult.data as ContractRow;
  const milestones = (milestoneResult.data ?? []) as MilestoneRow[];
  const milestoneIds = milestones.map((item) => item.id);
  const rows = milestoneIds.length
    ? (((await supabase.from("deliverables").select("*").in("milestone_id", milestoneIds).order("version_number", { ascending: false })).data ?? []) as DeliverableRow[])
    : [];
  const deliverables = await Promise.all(
    rows.map(async (item) => {
      if (!item.file_path) return item;
      const signed = await supabase.storage.from("contract-deliverables").createSignedUrl(item.file_path, 600);
      return { ...item, url: signed.data?.signedUrl ?? null };
    }),
  );
  const diary =
    contract.contract_type === "hourly"
      ? (((
          await supabase
            .from("work_diary_entries")
            .select("id,contract_id,work_date,minutes,memo,billable,status,created_at,updated_at")
            .eq("freelancer_user_id", userId)
            .eq("contract_id", contractId)
            .order("work_date", { ascending: false })
            .order("created_at", { ascending: false })
            .limit(50)
        ).data ?? []) as WorkDiaryEntry[])
      : [];
  return {
    contract,
    summary: summaryOf(summaryResult.data),
    milestones,
    deliverables,
    events: (eventResult.data ?? []) as ContractEventRow[],
    diary,
  };
}

/** change_milestone_state (freelancers: start work on a funded milestone). */
export async function changeMilestoneState(milestoneId: string, status: string, reason?: string | null): Promise<void> {
  unwrap(await supabase.rpc("change_milestone_state", { p_milestone_id: milestoneId, p_new_status: status, p_reason: reason || null }), undefined, safeContractError);
}

/** change_contract_state (freelancers: pause / resume). */
export async function changeContractState(contractId: string, status: string, reason?: string | null): Promise<void> {
  unwrap(await supabase.rpc("change_contract_state", { p_contract_id: contractId, p_new_status: status, p_reason: reason || null }), undefined, safeContractError);
}

export type DeliverableFile = PickedFile & { uri: string };

/**
 * Uploads the file to contract-deliverables (same path scheme as the web),
 * then submit_milestone_work. A failed submission removes the upload.
 */
export async function submitMilestoneWork({
  userId,
  contractId,
  milestoneId,
  message,
  file,
}: {
  userId: string;
  contractId: string;
  milestoneId: string;
  message: string;
  file: DeliverableFile | null;
}): Promise<void> {
  let path: string | null = null;
  if (file) {
    path = deliverablePath(contractId, milestoneId, userId, Crypto.randomUUID(), file.name);
    let bytes: ArrayBuffer;
    try {
      bytes = await new File(file.uri).arrayBuffer();
    } catch (cause) {
      throw new ApiError({ message: `deliverable file could not be read: ${String(cause)}` }, undefined, safeContractError);
    }
    const upload = await supabase.storage.from("contract-deliverables").upload(path, bytes, { contentType: file.type, upsert: false });
    if (upload.error) throw new ApiError(upload.error, undefined, safeContractError);
  }
  const result = await supabase.rpc("submit_milestone_work", {
    p_milestone_id: milestoneId,
    p_message: message,
    p_file_path: path,
    p_file_name: file?.name || null,
    p_content_type: file?.type || null,
    p_size_bytes: file?.size || null,
  });
  if (result.error) {
    if (path) await supabase.storage.from("contract-deliverables").remove([path]);
    throw new ApiError(result.error, undefined, safeContractError);
  }
}

// ---- Work diary (hourly contracts) -----------------------------------------

export async function addWorkDiaryEntry(
  userId: string,
  values: { contractId: string; workDate: string; hours: string; memo: string; billable: boolean },
): Promise<void> {
  unwrap(
    await supabase.from("work_diary_entries").insert({
      contract_id: values.contractId,
      freelancer_user_id: userId,
      work_date: values.workDate,
      minutes: Math.round(Number(values.hours) * 60),
      memo: values.memo.trim(),
      billable: values.billable,
    }),
    "The work diary entry could not be saved.",
    safeReportsError,
  );
}

export async function removeWorkDiaryEntry(entryId: string): Promise<void> {
  unwrap(await supabase.from("work_diary_entries").delete().eq("id", entryId), "The entry could not be removed.", safeReportsError);
}
