import * as webRoutes from "../../../../public/goworkora/routing/site-routes.js";
import * as webText from "../../../../public/goworkora/shared/notification-text.js";
import * as webWorkflow from "../../../../public/goworkora/features/messaging/workflow.js";

import { notificationCategory, notificationDisplayText, notificationFilterSegments, notificationMatches } from "@/api/notifications";
import { isExpoPushToken } from "@/api/push";

import { legacyHashPath, notificationRoute, pathFromLegacyHash } from "./route";

const CONVERSATION = "9e0cc899-1835-4534-9bd5-63255fa9b9e9";

describe("notificationRoute", () => {
  it("opens conversations natively for both roles", () => {
    expect(notificationRoute({ action_url: `#messages/${CONVERSATION}` }, "freelancer")).toEqual({ kind: "native", href: `/messages/${CONVERSATION}` });
    expect(notificationRoute({ action_url: `#messages/${CONVERSATION}` }, "client")).toEqual({ kind: "native", href: `/messages/${CONVERSATION}` });
    expect(notificationRoute({ action_url: "#messages" }, "client")).toEqual({ kind: "native", href: "/client/messages" });
    expect(
      notificationRoute({ action_url: null, notification_type: "new_message", data: { conversation_id: CONVERSATION } }, "freelancer"),
    ).toEqual({ kind: "native", href: `/messages/${CONVERSATION}` });
  });

  it("maps account, profile and support links to the shared screens", () => {
    expect(notificationRoute({ action_url: "#dashboard/freelancer" }, "freelancer")).toEqual({ kind: "native", href: "/freelancer" });
    expect(notificationRoute({ action_url: "#dashboard/client" }, "client")).toEqual({ kind: "native", href: "/client" });
    expect(notificationRoute({ action_url: "#onboarding/freelancer" }, "freelancer")).toEqual({ kind: "native", href: "/profile/edit" });
    expect(notificationRoute({ action_url: "#settings" }, "client")).toEqual({ kind: "native", href: "/settings" });
    expect(notificationRoute({ action_url: "#notifications" }, "client")).toEqual({ kind: "native", href: "/notifications" });
    expect(notificationRoute({ action_url: "#support", data: { support_request_id: "cdf13db4-9071-4574-93dd-b2aeea283a94" } }, "client")).toEqual({
      kind: "native",
      href: "/support/cdf13db4-9071-4574-93dd-b2aeea283a94",
    });
    expect(notificationRoute({ action_url: "#support" }, "freelancer")).toEqual({ kind: "native", href: "/support" });
  });

  it("uses the role's tab screens and falls back to the website", () => {
    expect(notificationRoute({ action_url: "#proposals/92b9c351-e878-4fb3-8ef1-31d34f55c854" }, "freelancer")).toEqual({
      kind: "native",
      href: "/freelancer/proposals/92b9c351-e878-4fb3-8ef1-31d34f55c854",
    });
    expect(notificationRoute({ action_url: "#proposals" }, "freelancer")).toEqual({ kind: "native", href: "/freelancer/proposals" });
    expect(notificationRoute({ action_url: "#proposals", data: { proposal_id: "p-1" } }, "freelancer")).toEqual({
      kind: "native",
      href: "/freelancer/proposals/p-1",
    });
    expect(notificationRoute({ action_url: "#contracts", data: { contract_id: "c-1" } }, "freelancer")).toEqual({
      kind: "native",
      href: "/freelancer/contracts/c-1",
    });
    expect(notificationRoute({ action_url: "#contracts/c1" }, "freelancer")).toEqual({ kind: "native", href: "/freelancer/contracts/c1" });
    expect(notificationRoute({ action_url: "#invitations" }, "freelancer")).toEqual({ kind: "native", href: "/freelancer/invitations" });
    expect(notificationRoute({ action_url: "#gosparks" }, "freelancer")).toEqual({ kind: "native", href: "/freelancer/gosparks" });
    expect(notificationRoute({ action_url: "#jobs/poster-series-1bbadcb0" }, "freelancer")).toEqual({
      kind: "native",
      href: "/freelancer/find-work/poster-series-1bbadcb0",
    });
    expect(notificationRoute({ action_url: "#jobs/manage" }, "freelancer")).toEqual({ kind: "website", path: "/app/jobs" });
    expect(notificationRoute({ action_url: "#jobs/timetable-poster-series-6170-1bbadcb0/proposals" }, "client")).toEqual({
      kind: "native",
      href: "/client/jobs/timetable-poster-series-6170-1bbadcb0/proposals",
    });
    expect(notificationRoute({ action_url: "#proposals", data: { proposal_id: "p-2" } }, "client")).toEqual({ kind: "native", href: "/client/jobs/proposals/p-2" });
    expect(notificationRoute({ action_url: "#payments" }, "client")).toEqual({ kind: "native", href: "/client/manage/payments" });
    expect(notificationRoute({ action_url: "#company" }, "client")).toEqual({ kind: "native", href: "/client/manage/company" });
    expect(notificationRoute({ action_url: "#talent/pipeline" }, "client")).toEqual({ kind: "native", href: "/client/talent" });
    expect(notificationRoute({ action_url: "#contracts/8d963f79-4e1e-45a8-9b97-27c94880d21b" }, "client")).toEqual({
      kind: "native",
      href: "/client/manage/contracts/8d963f79-4e1e-45a8-9b97-27c94880d21b",
    });
    expect(notificationRoute({ action_url: "#payments" }, "freelancer")).toEqual({ kind: "native", href: "/freelancer/earnings" });
    expect(notificationRoute({ action_url: "#company/members" }, "client")).toEqual({ kind: "native", href: "/client/manage/company/members" });
    expect(notificationRoute({ action_url: "#disputes/d1" }, "client")).toEqual({ kind: "website", path: "/app/disputes/d1" });
    expect(notificationRoute({ action_url: "#briefing", notification_type: "client_briefing" }, "client")).toEqual({ kind: "website", path: "/app/briefing" });
  });

  it("ignores unsafe and admin links", () => {
    expect(notificationRoute({ action_url: "javascript:alert(1)" }, "client")).toEqual({ kind: "none" });
    expect(notificationRoute({ action_url: "https://evil.example" }, "client")).toEqual({ kind: "none" });
    expect(notificationRoute({ action_url: "#admin/support" }, "client")).toEqual({ kind: "none" });
    expect(notificationRoute({ action_url: "#messages/../../x" }, "client")).toEqual({ kind: "none" });
    expect(legacyHashPath("#")).toBeNull();
  });
});

describe("web parity", () => {
  const hashes = [
    "#top", "#account", "#talent", "#talent?q=design", "#freelancers/ada", "#jobs", "#jobs/manage", "#jobs/new",
    "#jobs/abc/edit", "#jobs/abc/proposals", "#jobs/abc", "#proposals/p1", "#interviews/i1", "#proposals", "#profile",
    "#dashboard/client", "#dashboard/freelancer", "#onboarding/client", "#settings/privacy", "#company/members", "#company",
    "#invitations", "#contracts/c1", "#contracts", "#reviews", "#disputes/d1", "#disputes", "#messages/m1", "#messages",
    "#notifications", "#payments", "#gosparks", "#gosparks?pack=1", "#reports", "#reports/transactions", "#reports/invoices",
    "#work-diary", "#talent/saved", "#talent/pipeline", "#admin", "#admin/security", "#admin/users", "#support", "#settings",
  ];
  it.each(["client", "freelancer"] as const)("pathFromLegacyHash matches routing/site-routes.js (%s)", (role) => {
    for (const hash of hashes) expect(pathFromLegacyHash(hash, role)).toBe(webRoutes.pathFromLegacyHash(hash, role));
  });

  it("notificationDisplayText matches shared/notification-text.js", () => {
    for (const text of ["Workora update", "Milestone funded in Stripe test mode.", "Paid  in test mode, thanks", "", null, "GoWorkora  ok"]) {
      expect(notificationDisplayText(text)).toBe(webText.notificationDisplayText(text));
    }
  });

  it("notificationCategory matches features/messaging/workflow.js", () => {
    for (const type of ["proposal_interview_scheduled", "proposal_offer_received", "new_invitation", "proposal_viewed", "new_message",
      "contract_created", "milestone_work_submitted", "payment_released", "review_submitted", "dispute_update", "credit_added", ""]) {
      expect(notificationCategory(type)).toBe(webWorkflow.notificationCategory(type));
    }
  });
});

describe("notification filters", () => {
  const items = [
    { notification_type: "new_message", read_at: null, title: "New message", body: "Hi" },
    { notification_type: "proposal_viewed", read_at: "2026-01-01", title: "Viewed", body: "" },
    { notification_type: "milestone_funded", read_at: null, title: "Funded", body: "Paid" },
  ];
  it("filters like the website", () => {
    expect(items.filter((item) => notificationMatches(item, "unread")).length).toBe(2);
    expect(items.filter((item) => notificationMatches(item, "messages")).length).toBe(1);
    expect(items.filter((item) => notificationMatches(item, "opportunities")).length).toBe(1);
    expect(items.filter((item) => notificationMatches(item, "work")).length).toBe(1);
    expect(items.filter((item) => notificationMatches(item, "all", "milestones")).length).toBe(1);
    expect(notificationFilterSegments(items, 2).map((segment) => segment.label)).toEqual([
      "All activity", "Unread (2)", "Messages (1)", "Opportunities (1)", "Work & payments",
    ]);
  });

  it("accepts only Expo push tokens", () => {
    expect(isExpoPushToken("ExponentPushToken[abcdefghij]")).toBe(true);
    expect(isExpoPushToken("ExpoPushToken[abc_def-123]")).toBe(true);
    expect(isExpoPushToken("fcm:abc")).toBe(false);
    expect(isExpoPushToken(undefined)).toBe(false);
  });
});
