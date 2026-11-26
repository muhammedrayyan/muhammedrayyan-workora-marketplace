import { readWebSource } from "@/features/settings/webSource.testutil";
import { queryKeys } from "@/api/queryKeys";

import { memberLiveQueryKeys, memberUpdateScope } from "./useMemberLive";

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
