// Live updates for member screens — port of public/goworkora/shared/member-live.js.
//
// The unread-badge channel (useUnreadCounts) already receives the member's new
// notifications in realtime and re-broadcasts each row (onNotificationReceived).
// When one announces an admin decision, the queries that show that state are
// invalidated so open screens update without pull-to-refresh: profile review,
// company verification, support replies, account requests and Sparks — and
// (app addition, QA N-5) the work itself: jobs, proposals, interviews, offers,
// contracts, milestones and payments, so a client's proposal list or a
// freelancer's proposal detail is never stale while it is open.
//
// Forms are never wiped: every editing screen seeds its local form state once
// from the query data and does not reset it when the data refetches, so an
// invalidation only refreshes what is displayed around the form.

import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect } from "react";

import { queryKeys } from "@/api/queryKeys";
import { onNotificationReceived } from "@/features/workspace/useUnreadCounts";

export type MemberUpdateScope = "profile" | "company" | "support" | "account" | "hiring" | "contracts" | "gosparks" | "work";

/** Query domains (first key part) that show jobs, proposals, contracts and payments for either role. */
export const WORK_QUERY_DOMAINS = ["jobs", "proposals", "contracts", "earnings", "dashboard", "client-jobs", "client-contracts", "payments", "talent"] as const;

/** Never refetched by live updates: screens whose form is seeded from the query (job editor). */
const FORM_QUERY_PARTS = new Set(["editor"]);

const DEBOUNCE_MS = 600;

/** Which part of the member's account a notification type changes (web: memberUpdateScope). */
export function memberUpdateScope(type: unknown): MemberUpdateScope | null {
  const value = String(type || "");
  if (value.startsWith("profile_approval_")) return "profile";
  if (value.startsWith("company_verification_") || value.startsWith("company_")) return "company";
  if (value.startsWith("support_request_")) return "support";
  if (value.startsWith("account_request_")) return "account";
  // Marketplace activity from the other side of a hire (the app refreshes these as "work").
  if (value.startsWith("proposal_") || value === "new_invitation" || value.startsWith("invitation_")) return "hiring";
  if (value.startsWith("contract_") || value.startsWith("milestone_") || value === "review_submitted" || value === "dispute_update") return "contracts";
  // Admin credits and reversals (credit_added, credit_adjusted) and purchases.
  if (!value.startsWith("admin_") && (value.startsWith("credit_") || value.includes("gospark"))) return "gosparks";
  return null;
}

/** App addition: notifications about the marketplace work itself (web pages reload on navigation instead). */
export function workUpdateScope(type: unknown): "work" | null {
  const value = String(type || "");
  if (value.startsWith("admin_")) return null;
  return /^(proposal_|job_|contract_|milestone_|dispute_|interview_|offer_|review_|talent_request_|new_invitation|invitation_|payment_|payout_)/.test(value)
    ? "work"
    : null;
}

/** True for queries a "work" update refreshes (this member's work domains, never a seeded form). */
export function isWorkQuery(queryKey: readonly unknown[], userId: string): boolean {
  return (
    (WORK_QUERY_DOMAINS as readonly string[]).includes(String(queryKey[0])) &&
    queryKey[1] === userId &&
    !queryKey.some((part) => FORM_QUERY_PARTS.has(String(part)))
  );
}

/** Query keys to invalidate for a set of scopes (prefix keys cover every query in that domain). */
export function memberLiveQueryKeys(userId: string, scopes: Iterable<MemberUpdateScope>): QueryKey[] {
  const keys: QueryKey[] = [];
  const add = (key: QueryKey) => {
    if (!keys.some((existing) => JSON.stringify(existing) === JSON.stringify(key))) keys.push(key);
  };
  for (const scope of scopes) {
    if (scope === "profile") {
      add(queryKeys.profile(userId));
      add(queryKeys.profileDomain(userId));
    } else if (scope === "company") {
      add(queryKeys.company(userId));
      add(queryKeys.profile(userId));
      // Client company screens (src/api/company.ts companyKeys).
      add(["company", userId]);
    } else if (scope === "support") {
      add(queryKeys.support(userId));
    } else if (scope === "account") {
      add(queryKeys.settings(userId));
      add(queryKeys.accountRequests(userId));
      add(queryKeys.profile(userId));
    } else if (scope === "gosparks") {
      add(queryKeys.goSparkWallet(userId));
    }
  }
  return keys;
}

/** Mounted once by MemberServices while the workspace is open. */
export function useMemberLive(userId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    let pending = new Set<MemberUpdateScope>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = onNotificationReceived((row) => {
      const scope = memberUpdateScope(row.notification_type) ?? workUpdateScope(row.notification_type);
      if (!scope) return;
      // The Sparks balance holds no member input: refresh it at once.
      if (scope === "gosparks") void queryClient.invalidateQueries({ queryKey: queryKeys.goSparkWallet(userId) });
      pending.add(scope);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const scopes = pending;
        pending = new Set();
        for (const queryKey of memberLiveQueryKeys(userId, scopes)) void queryClient.invalidateQueries({ queryKey });
        if (scopes.has("work") || scopes.has("hiring") || scopes.has("contracts")) void queryClient.invalidateQueries({ predicate: (query) => isWorkQuery(query.queryKey, userId) });
      }, DEBOUNCE_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [queryClient, userId]);
}
