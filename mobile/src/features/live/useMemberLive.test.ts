import { readWebSource } from "@/features/settings/webSource.testutil";
import { queryKeys } from "@/api/queryKeys";

import { isWorkQuery, memberLiveQueryKeys, memberUpdateScope, workUpdateScope } from "./useMemberLive";

// member-live.js imports unread-badges.js with a cache-busting query string
// that jest cannot resolve, so the pure function is lifted from the source.
const source = readWebSource("shared/member-live.js");
const body = /export function memberUpdateScope\(type\) \{([\s\S]*?)\n\}/.exec(source)?.[1];
 
const webMemberUpdateScope = new Function("type", body ?? "throw new Error('memberUpdateScope not found')") as (type: unknown) => string | null;

describe("memberUpdateScope (parity with shared/member-live.js)", () => {
  const types = [
    "profile_approval_approved",
    "profile_approval_changes_requested",
    "company_verification_verified",
    "company_member_added",
    "support_request_reply",
    "support_request_resolved",
    "account_request_approved",
    "credit_added",
    "credit_adjusted",
    "gospark_purchase_completed",
    "admin_credit_added",
    "admin_gospark_grant",
    "message_received",
    "proposal_submitted",
    "",
    null,
    undefined,
  ];
  it.each(types)("matches the website for %p", (type) => {
    expect(memberUpdateScope(type)).toBe(webMemberUpdateScope(type));
  });
});

describe("memberLiveQueryKeys", () => {
  it("maps each scope to the affected queries without duplicates", () => {
    expect(memberLiveQueryKeys("u1", ["profile"])).toEqual([queryKeys.profile("u1"), queryKeys.profileDomain("u1")]);
    expect(memberLiveQueryKeys("u1", ["company", "profile"])).toEqual([
      queryKeys.company("u1"),
      queryKeys.profile("u1"),
      ["company", "u1"],
      queryKeys.profileDomain("u1"),
    ]);
    expect(memberLiveQueryKeys("u1", ["support"])).toEqual([queryKeys.support("u1")]);
    expect(memberLiveQueryKeys("u1", ["account"])).toEqual([
      queryKeys.settings("u1"),
      queryKeys.accountRequests("u1"),
      queryKeys.profile("u1"),
    ]);
    expect(memberLiveQueryKeys("u1", ["gosparks"])).toEqual([queryKeys.goSparkWallet("u1")]);
  });
});

describe("work updates (QA N-5)", () => {
  it("classifies marketplace work notifications, never admin ones", () => {
    for (const type of ["proposal_submitted", "proposal_interview_response", "contract_created", "milestone_funded", "job_moderation_hidden", "new_invitation"]) {
      expect(workUpdateScope(type)).toBe("work");
    }
    for (const type of ["admin_support_request", "new_message", "support_request_reply", "profile_approval_approved"]) {
      expect(workUpdateScope(type)).toBeNull();
    }
  });

  it("refreshes this member's work queries but never a seeded form or another member's data", () => {
    expect(isWorkQuery(["client-jobs", "u1", "list"], "u1")).toBe(true);
    expect(isWorkQuery(["client-jobs", "u1", "proposal", "p1"], "u1")).toBe(true);
    expect(isWorkQuery(["proposals", "u1", "detail", "p1"], "u1")).toBe(true);
    expect(isWorkQuery(["client-jobs", "u1", "editor", "slug"], "u1")).toBe(false);
    expect(isWorkQuery(["client-jobs", "u2", "list"], "u1")).toBe(false);
    expect(isWorkQuery(["settings", "u1"], "u1")).toBe(false);
  });
});
