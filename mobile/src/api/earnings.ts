// Read-only earnings, transactions and statements — the same RPCs and
// columns as the website's features/freelancer/workspace.js (reportsOverview,
// transactionsPage, invoicesPage).

import type { FinancialSummaryRow, TransactionRow } from "@/features/freelancer/money";
import { supabase } from "@/lib/supabase";

import { safeReportsError, unwrap } from "./errors";

export const TRANSACTION_PAGE_SIZE = 40;

export type EarningsOverview = {
  summary: FinancialSummaryRow[];
  activeContracts: number;
  contracts: { id: string; title: string; contract_type: string; status: string }[];
  /** null when the work diary could not be read */
  weeklyMinutes: number | null;
};

export async function loadEarningsOverview(userId: string): Promise<EarningsOverview> {
  const since = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const [summary, contracts, diary] = await Promise.all([
    supabase.rpc("freelancer_financial_summary"),
    supabase
      .from("contracts")
      .select("id,title,contract_type,currency,hourly_rate_minor,status,started_at,completed_at")
      .eq("freelancer_user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(150),
    supabase.from("work_diary_entries").select("minutes").eq("freelancer_user_id", userId).gte("work_date", since),
  ]);
  const summaryRows = (unwrap(summary, "Financial reports could not be loaded.", safeReportsError) ?? []) as FinancialSummaryRow[];
  const contractRows = (unwrap(contracts, "Financial reports could not be loaded.", safeReportsError) ?? []) as EarningsOverview["contracts"];
  const weeklyMinutes = diary.error ? null : ((diary.data ?? []) as { minutes: number }[]).reduce((total, entry) => total + Number(entry.minutes || 0), 0);
  return {
    summary: summaryRows,
    contracts: contractRows,
    activeContracts: contractRows.filter((contract) => contract.status === "active").length,
    weeklyMinutes,
  };
}

/** payment_transactions where the freelancer is the payee, newest first, 40 per page. */
export async function loadTransactions(userId: string, page: number, type = ""): Promise<{ rows: TransactionRow[]; count: number }> {
  const from = page * TRANSACTION_PAGE_SIZE;
  let query = supabase
    .from("payment_transactions")
    .select(
      "id,contract_id,milestone_id,transaction_type,provider,provider_reference,amount_minor,platform_fee_minor,net_amount_minor,currency,status,processed_at,created_at",
      { count: "exact" },
    )
    .eq("payee_user_id", userId)
    .order("created_at", { ascending: false })
    .range(from, from + TRANSACTION_PAGE_SIZE - 1);
  if (type) query = query.eq("transaction_type", type);
  const { data, error, count } = await query;
  if (error) unwrap({ data: null, error }, "Transaction history could not be loaded.", safeReportsError);
  return { rows: (data ?? []) as TransactionRow[], count: Number(count || 0) };
}
