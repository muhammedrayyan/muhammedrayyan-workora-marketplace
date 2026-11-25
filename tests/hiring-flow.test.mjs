import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { filterAndSortJobs, formatInterviewTime, parseJobsRoute } from "../public/goworkora/features/jobs/workflow.js";
import { legacyHashFromPath, matchRoute, pathFromLegacyHash } from "../public/goworkora/routing/site-routes.js";
import { readShellSource } from "./shell-source.mjs";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("job discovery searches required skills and applies every visible filter", () => {
  const jobs = [
    { id: "skill-match", title: "Operations assistant", description: "Support a small team", category: "Operations", engagement_type: "hourly", experience_level: "intermediate", published_at: "2026-10-24", application_deadline: "2026-10-28", hourly_max_minor: 6000, skillNames: ["Calendar Management"] },
    { id: "different", title: "Illustration project", description: "Create artwork", category: "Design & Creative", engagement_type: "fixed", experience_level: "expert", published_at: "2026-10-25", application_deadline: "2026-10-27", budget_max_minor: 12000, skillNames: ["Illustration"] },
  ];

  assert.deepEqual(filterAndSortJobs(jobs, { query: "calendar management" }).map((job) => job.id), ["skill-match"]);
  assert.deepEqual(filterAndSortJobs(jobs, { category: "Operations" }).map((job) => job.id), ["skill-match"]);
  assert.deepEqual(filterAndSortJobs(jobs, { engagement: "fixed" }).map((job) => job.id), ["different"]);
  assert.deepEqual(filterAndSortJobs(jobs, { experience: "expert" }).map((job) => job.id), ["different"]);
  assert.deepEqual(filterAndSortJobs(jobs, { savedOnly: true, savedIds: new Set(["skill-match"]) }).map((job) => job.id), ["skill-match"]);
  assert.deepEqual(filterAndSortJobs(jobs, { sort: "newest" }).map((job) => job.id), ["different", "skill-match"]);
  assert.deepEqual(filterAndSortJobs(jobs, { sort: "deadline" }).map((job) => job.id), ["different", "skill-match"]);
  assert.deepEqual(filterAndSortJobs(jobs, { sort: "budget-high" }).map((job) => job.id), ["different", "skill-match"]);
});

test("interview rooms have protected canonical and legacy routes", () => {
  assert.deepEqual(parseJobsRoute("#proposals/proposal-123?action=offer"), { view: "proposal-detail", proposalId: "proposal-123", action: "offer" });
  const id = "123e4567-e89b-12d3-a456-426614174000";
  assert.deepEqual(parseJobsRoute(`#interviews/${id}`), { view: "interview", interviewId: id });
  assert.deepEqual(matchRoute(`/app/interviews/${id}`)?.roles, ["client", "freelancer"]);
  assert.equal(legacyHashFromPath(`/app/interviews/${id}`), `#interviews/${id}`);
  assert.equal(pathFromLegacyHash(`#interviews/${id}`, "client"), `/app/interviews/${id}`);
});

test("proposal hiring uses an accepted freelancer offer and schedules private screening calls", async () => {
  const [migration, jobs, accountPages, routes, index, contracts, notifications, notificationWorkflow, pushMigration, pushWorker, serviceWorker, pushWorkflow, reviewMigration, reviewUi] = await Promise.all([
    text("../supabase/migrations/20261026120000_job_proposal_hiring_flow.sql"),
    text("../public/goworkora/features/jobs/experience.js"),
    text("../public/goworkora/pages/account-pages.js"),
    text("../public/goworkora/routing/site-routes.js"),
    readShellSource(),
    text("../public/goworkora/features/contracts/experience.js"),
    text("../public/goworkora/features/messaging/experience.js"),
    text("../public/goworkora/features/messaging/workflow.js"),
    text("../supabase/migrations/20261026130000_web_push_notifications.sql"),
    text("../supabase/functions/notification-push-worker/index.ts"),
    text("../public/goworkora/service-worker.js"),
    text("../.github/workflows/notification-push-worker.yml"),
    text("../supabase/migrations/20260719200000_trust_admin_revenue.sql"),
    text("../public/goworkora/features/trust-admin/experience.js"),
  ]);

  for (const object of ["proposal_offers", "proposal_interviews"]) assert.match(migration, new RegExp(`create table if not exists public\\.${object}`));
  for (const rpc of ["send_proposal_offer", "schedule_proposal_interview", "respond_to_proposal_interview", "respond_to_proposal_offer"]) {
    assert.match(migration, new RegExp(`create or replace function public\\.${rpc}`));
    assert.match(migration, new RegExp(`grant execute on function public\\.${rpc}`));
  }
  assert.match(migration, /freelancer must accept an offer before creating a contract/i);
  assert.match(migration, /where proposal_id = p_proposal_id and status = 'accepted'/);
  assert.match(migration, /proposal_offer_received/);
  assert.match(migration, /proposal_interview_scheduled/);
  assert.match(migration, /public\.get_freelancer_job_feed/);
  assert.match(migration, /freelancer_skill\.skill_id = job_skill\.skill_id/);
  assert.match(migration, /matching_freelancer_skill\.freelancer_user_id = caller_id/);
  assert.match(migration, /job\.visibility = 'public'/);

  assert.match(jobs, /schedule_proposal_interview/);
  assert.match(jobs, /send_proposal_offer/);
  assert.match(jobs, /action=offer/);
  assert.match(jobs, /wj-offer-form/);
  assert.match(jobs, /scrollIntoView/);
  assert.match(jobs, /respond_to_proposal_offer/);
  assert.match(jobs, /getUserMedia/);
  assert.match(jobs, /workora-interview-/);
  assert.doesNotMatch(jobs, /accept_proposal_atomically/);
  assert.doesNotMatch(jobs, /data-hire=/);
  assert.match(accountPages, /get_freelancer_job_feed/);
  assert.match(routes, /\/app\/interviews\/:interviewId/);
  assert.match(index, /#interviews/);
  assert.match(contracts, /Review (?:freelancer|this experience)/);
  assert.match(notifications, /notification-icon--\$\{kind\}/);
  assert.match(notifications, /type\.includes\('interview'\).*kind = 'interviews'/);
  assert.match(notifications, /type\.includes\('offer'\).*kind = 'offers'/);
  assert.match(notifications, /Notification\.requestPermission/);
  assert.match(notifications, /serviceWorker\.register\('\/service-worker\.js'/);
  assert.match(notifications, /pushManager\.subscribe/);
  assert.match(notifications, /functions\.invoke\('notification-push-worker'/);
  for (const object of ["push_subscriptions", "notification_push_queue"]) assert.match(pushMigration, new RegExp(`create table if not exists public\\.${object}`));
  assert.match(pushMigration, /create or replace function public\.queue_notification_push/);
  assert.match(pushMigration, /create or replace function public\.claim_notification_push_queue/);
  assert.match(pushWorker, /WORKORA_VAPID_PRIVATE_KEY/);
  assert.match(pushWorker, /sendNotification\(/);
  assert.match(serviceWorker, /addEventListener\('push'/);
  assert.match(serviceWorker, /showNotification/);
  assert.match(serviceWorker, /notificationclick/);
  assert.match(pushWorkflow, /notification-push-worker/);
  assert.match(reviewMigration, /Only completed contracts are eligible for review/);
  assert.match(reviewMigration, /client_to_freelancer/);
  assert.match(reviewMigration, /freelancer_to_client/);
  assert.match(reviewUi, /A completed contract can be reviewed once in each direction/);
  assert.match(notificationWorkflow, /value\.includes\("interview"\)\) return "Interviews"/);
  assert.match(notificationWorkflow, /value\.includes\("offer"\)\) return "Offers"/);
});


test("interview times are labelled in the viewer timezone and name the scheduler zone when it differs", () => {
  const london = formatInterviewTime("2026-11-24T20:00:00Z", "America/Toronto", "Europe/London");
  assert.match(london, /^Tuesday, November 24, 2026 at 8:00 PM GMT/);
  assert.match(london, /3:00 PM EST for the scheduler\)$/);
  assert.equal(formatInterviewTime("2026-11-24T20:00:00Z", "America/Toronto", "America/Toronto"), "Tuesday, November 24, 2026 at 3:00 PM EST");
  assert.equal(formatInterviewTime("not a date", "UTC", "UTC"), "Time not set");
});

test("irreversible proposal and offer decisions ask for confirmation first", async () => {
  const source = await text("../public/goworkora/features/jobs/experience.js");
  // Proposal detail, My proposals and the job page all confirm a withdrawal.
  assert.equal(source.match(/title:'Withdraw this proposal\?'/g)?.length, 3);
  assert.match(source, /title:'Decline this offer\?'/);
  assert.match(source, /title:'Accept this offer\?'/);
  // Declining a proposal confirms through the reason dialog in both client views.
  assert.equal(source.match(/result=await rejectWithReason\(/g)?.length, 2);
  const dialog = await text("../public/goworkora/features/jobs/reject-dialog.js");
  assert.match(dialog, /heading\.textContent = "Decline this proposal\?"/);
});
