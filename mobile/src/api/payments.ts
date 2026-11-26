// Client payments — the same queries as the website's
// features/payments/experience.js (renderPayments), role-gated like the web:
// company recruiters, viewers and members do not handle money.

import { loadClientCompanyAccess } from "@/api/company";
import { COMPANY_PAYMENT_ROLES } from "@/features/client/access";
import { unwrapWith } from "@/features/client/apiError";
import type { ContractRow, MilestoneRow } from "@/features/client/contracts/contractRules";
import { safePaymentError, transactionTotalsByCurrency, type Totals, type TransactionRow } from "@/features/client/payments/paymentRules";
import { supabase } from "@/lib/supabase";

export const paymentKeys = {
  overview: (userId: string) => ["payments", userId, "overview"] as const,
};

export type PaymentsOverview =
  | { kind: "company_handled" }
  | {
      kind: "loaded";
      transactions: TransactionRow[];
      contracts: ContractRow[];
      milestones: MilestoneRow[];
      totalsByCurrency: [string, Totals][];
    };

export async function loadPaymentsOverview(userId: string): Promise<PaymentsOverview> {
  const [transactionsResult, contractsResult] = await Promise.all([
    supabase.from("payment_transactions").select("*").order("created_at", { ascending: false }).limit(100),
    supabase.from("contracts").select("*").order("updated_at", { ascending: false }),
  ]);
  const transactions = (unwrapWith(transactionsResult, safePaymentError) as TransactionRow[]) || [];
  const contracts = (contractsResult.data as ContractRow[]) || [];
  if (!contracts.length && !transactions.length) {
    const access = await loadClientCompanyAccess(userId).catch(() => null);
    if (access?.companyId && !COMPANY_PAYMENT_ROLES.includes(access.companyRole ?? "")) return { kind: "company_handled" };
  }
  const ids = contracts.map((item) => item.id);
  const milestones = ids.length ? ((await supabase.from("milestones").select("*").in("contract_id", ids).order("sequence")).data as MilestoneRow[]) || [] : [];
  return {
    kind: "loaded",
    transactions,
    contracts,
    milestones,
    totalsByCurrency: transactionTotalsByCurrency(transactions, [...contracts.map((item) => item.currency), ...milestones.map((item) => item.currency)]),
  };
}
