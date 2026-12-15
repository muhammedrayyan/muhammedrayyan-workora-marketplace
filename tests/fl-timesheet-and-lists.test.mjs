import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { groupByWeek, timesheetCsv, timesheetTotals, validateTimesheetEntry, weekStart, formatDuration } from "../public/goworkora/shared/timesheet.js";
import { legacyHashFromPath, matchRoute, pathFromLegacyHash, publicRedirectFor } from "../public/goworkora/routing/site-routes.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("timesheet weeks start on Monday and totals split this week from last week", () => {
  assert.equal(weekStart("2026-11-29"), "2026-11-23", "Sunday belongs to the week that started Monday");
  assert.equal(weekStart("2026-11-23"), "2026-11-23");
  const entries = [
    { id: "a", work_date: "2026-11-27", minutes: 120, status: "recorded" },
    { id: "b", work_date: "2026-11-24", minutes: 60, status: "recorded" },
    { id: "c", work_date: "2026-11-18", minutes: 90, status: "recorded" },
    { id: "d", work_date: "2026-11-25", minutes: 600, status: "void" },
  ];
  const totals = timesheetTotals(entries, new Date("2026-11-29T10:00:00"));
  assert.deepEqual(totals, { thisWeekMinutes: 180, lastWeekMinutes: 90, totalMinutes: 270 });
  const weeks = groupByWeek(entries);
  assert.deepEqual(weeks.map((week) => [week.start, week.minutes]), [["2026-11-23", 180], ["2026-11-16", 90]]);
  assert.equal(formatDuration(200), "3h 20m");
});

test("timesheet entries are validated like the database and exported with their edit history", () => {
  const today = new Date("2026-11-29T10:00:00");
  assert.deepEqual(validateTimesheetEntry({ workDate: "2026-11-28", hours: "2.5", memo: "Wireframes" }, today), {});
  assert.ok(validateTimesheetEntry({ workDate: "2026-11-30", hours: "1", memo: "Later" }, today).workDate);
  assert.ok(validateTimesheetEntry({ workDate: "2026-11-28", hours: "25", memo: "Long day" }, today).hours);
  assert.ok(validateTimesheetEntry({ workDate: "2026-11-28", hours: "1", memo: "x" }, today).memo);
  const csv = timesheetCsv([{ contract_id: "k", work_date: "2026-11-28", minutes: 120, memo: 'Said "hi"', source: "manual", edited_at: "2026-11-29T00:00:00Z", original_minutes: 90, billable: true, status: "recorded" }], new Map([["k", "Retainer"]]));
  assert.match(csv, /"2026-11-28","Retainer","2\.00","120","Said ""hi""","Manual","Yes","1\.50","Yes","recorded"/);
});

test("the client can lock manual time and choose tracker captures; webcam needs the freelancer's consent", async () => {
  const sql = await read("supabase/migrations/20261129110000_timesheets.sql");
  assert.match(sql, /if caller_id <> contract_record\.client_user_id then\s+raise exception 'Only the client can change timesheet settings'/, "admins go through the audited admin function");
  assert.match(sql, /if caller_id is null or caller_id <> contract_record\.freelancer_user_id then\s+raise exception 'Only the freelancer can give or withdraw webcam consent'/);
  assert.match(sql, /when coalesce\(settings\.capture_mode, 'active_screen'\) = 'all_displays_webcam' and not coalesce\(settings\.webcam_consent, false\) then 'all_displays'/);
  assert.match(sql, /raise exception 'The client has locked timesheet editing for this contract'/);
  assert.match(sql, /raise exception 'Tracked time is recorded by the GoWorkora tracker'/, "nobody can type in 'tracked' time");
  assert.match(sql, /new\.original_minutes := coalesce\(old\.original_minutes, old\.minutes\);/, "the first edit keeps the original minutes");
  assert.match(sql, /revoke all on public\.contract_timesheet_settings from public, anon, authenticated;\ngrant select on public\.contract_timesheet_settings to authenticated;/, "settings change only through the functions");
  assert.match(sql, /insert into storage\.buckets[^;]*'tracker-snapshots', 'tracker-snapshots', false/);
  assert.match(sql, /and \(kind = 'screen' or \(public\.contract_timesheet_rules\(contract_id\)->>'effective_capture_mode'\) = 'all_displays_webcam'\)/);
});

test("Work diary is now Timesheet and GoSparks are Sparks, with the old addresses redirecting", async () => {
  assert.equal(matchRoute("/app/timesheet")?.title, "Timesheet | GoWorkora");
  assert.equal(publicRedirectFor("/app/work-diary?page=2"), "/app/timesheet?page=2");
  assert.equal(publicRedirectFor("/app/gosparks?purchase=success"), "/app/sparks?purchase=success");
  assert.equal(pathFromLegacyHash("#work-diary", "freelancer"), "/app/timesheet");
  assert.equal(pathFromLegacyHash("#gosparks", "freelancer"), "/app/sparks");
  assert.equal(legacyHashFromPath("/app/timesheet", "freelancer"), "#timesheet");
  const label = await read("supabase/migrations/20261129130000_sparks_name.sql");
  assert.match(label, /then ' Spark' else ' Sparks' end/);
  const text = await import("../public/goworkora/shared/notification-text.js");
  assert.equal(text.notificationDisplayText("You received 20 GoSparks and 1 GoSpark bonus"), "You received 20 Sparks and 1 Spark bonus");
  for (const file of ["features/jobs/experience.js", "pages/account-pages.js", "shared/freelancer-chrome.js", "shared/workspace-shell.js", "pages/public-content.js"]) {
    assert.doesNotMatch(await read(`public/goworkora/${file}`), /\bGoSparks?\b/, file);
  }
  assert.doesNotMatch(await read("public/goworkora/shared/freelancer-chrome.js"), /Work diary/);
});

test("freelancer proposals sit in status tabs and every sent proposal can be opened", async () => {
  const jobs = await read("public/goworkora/features/jobs/experience.js");
  assert.match(jobs, /\['offers','Offers & hired',\['accepted'\]/);
  assert.match(jobs, /:`<a class="primary" href="#proposals\/\$\{esc\(proposal\.id\)\}">\$\{pending\?'Review offer':'View proposal'\}<\/a>`/);
  assert.match(jobs, /if\(pendingOfferIds\.has\(proposal\.id\)\)return 'offers';/, "a pending offer moves the proposal to Offers");
});

test("contracts sit in status tabs; hourly contracts open on their timesheet", async () => {
  const contracts = await read("public/goworkora/features/contracts/experience.js");
  assert.match(contracts, /\['attention', 'Needs attention', \['pending_funding', 'paused', 'disputed'\]\]/);
  assert.match(contracts, /data-open-tab="timesheet"/);
  assert.match(contracts, /contract\.contract_type === 'hourly'\s+\? \[\['timesheet', 'Timesheet'\]/);
  assert.match(contracts, /const canEdit = \(entry\) => isFreelancer && active && !locked && entry\.status === 'recorded';/);
});

test("older notification links (#dashboard, #support, #settings, #jobs) open the right page instead of the homepage", () => {
  assert.equal(pathFromLegacyHash("#dashboard", "freelancer"), "/app/freelancer");
  assert.equal(pathFromLegacyHash("#dashboard", "client"), "/app/client");
  assert.equal(pathFromLegacyHash("#support?request=1"), "/app/support?request=1");
  assert.equal(pathFromLegacyHash("#settings"), "/app/settings");
  assert.equal(pathFromLegacyHash("#jobs", "client"), "/app/jobs", "a client's job notice opens their jobs");
  assert.equal(pathFromLegacyHash("#jobs", "freelancer"), "/find-work");
});
