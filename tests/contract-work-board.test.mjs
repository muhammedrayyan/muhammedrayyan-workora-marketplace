import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  canPlanTasks,
  taskActions,
  taskProgress,
  validateTaskDraft,
  workBoard,
} from "../public/goworkora/features/contracts/workflow.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-01T00:00:00Z");
const due = (days) => new Date(NOW + days * DAY).toISOString();

test("task progress weighs by hours when every task has an estimate", () => {
  assert.equal(taskProgress([{ status: "done", estimate_hours: 6 }, { status: "todo", estimate_hours: 2 }]).percent, 75);
  // One task without an estimate: fall back to counting tasks.
  assert.equal(taskProgress([{ status: "done", estimate_hours: 6 }, { status: "todo" }]).percent, 50);
  assert.deepEqual(taskProgress([]), { total: 0, done: 0, inProgress: 0, percent: 0, estimateHours: 0, remainingHours: 0 });
});

test("the board weighs milestones by value and reports time and money left", () => {
  const board = workBoard({
    now: NOW,
    loggedMinutes: 330,
    milestones: [
      { id: "a", title: "Research", status: "in_progress", amount_minor: 300000, funding_source: "verified", due_at: due(10) },
      { id: "b", title: "Design", status: "released", amount_minor: 100000, funding_source: "verified", due_at: due(-5) },
      { id: "c", title: "Build", status: "draft", amount_minor: 100000, funding_source: "unfunded", due_at: due(20) },
      { id: "x", title: "Dropped", status: "cancelled", amount_minor: 900000 },
    ],
    tasks: [
      { milestone_id: "a", status: "done", estimate_hours: 4, sequence: 1 },
      { milestone_id: "a", status: "in_progress", estimate_hours: 4, sequence: 2 },
    ],
  });
  // Research is half done (60% of value), Design is paid (20%), Build not started (20%).
  assert.equal(board.percent, 50);
  assert.equal(board.tasksDone, 1);
  assert.equal(board.tasksTotal, 2);
  assert.equal(board.remainingHours, 4);
  assert.equal(board.loggedHours, 5.5);
  assert.equal(board.releasedMinor, 100000);
  assert.equal(board.escrowMinor, 300000);
  assert.equal(board.unfundedMinor, 100000);
  assert.equal(board.nextDue.title, "Research");
  assert.equal(board.milestones.length, 3, "cancelled milestones are left off the board");
  assert.equal(board.health, "on_track");
});

test("milestones close to or past their due date are flagged", () => {
  const soon = workBoard({ now: NOW, milestones: [{ id: "a", title: "A", status: "in_progress", amount_minor: 1, due_at: due(2) }],
    tasks: [{ milestone_id: "a", status: "todo" }, { milestone_id: "a", status: "done" }] });
  assert.equal(soon.health, "at_risk");
  const late = workBoard({ now: NOW, milestones: [{ id: "a", title: "A", status: "in_progress", amount_minor: 1, due_at: due(-1) }] });
  assert.equal(late.health, "overdue");
  const review = workBoard({ now: NOW, milestones: [{ id: "a", title: "A", status: "submitted", amount_minor: 1, due_at: due(-1) }] });
  assert.equal(review.health, "awaiting_review", "delivered work is waiting on the client, not late");
  const done = workBoard({ now: NOW, milestones: [{ id: "a", title: "A", status: "approved", amount_minor: 1 }] });
  assert.equal(done.health, "complete");
  assert.equal(done.percent, 100);
});

test("only the freelancer moves tasks, and only on an active contract", () => {
  const active = { status: "active" };
  const milestone = { status: "in_progress" };
  assert.deepEqual(taskActions({ status: "todo", created_by_user_id: "f" }, "freelancer", active, milestone, "f"), ["start", "remove"]);
  assert.deepEqual(taskActions({ status: "in_progress", created_by_user_id: "c" }, "freelancer", active, milestone, "f"), ["done", "todo"]);
  assert.deepEqual(taskActions({ status: "done", created_by_user_id: "f" }, "freelancer", active, milestone, "f"), ["reopen"]);
  assert.deepEqual(taskActions({ status: "todo", created_by_user_id: "c" }, "client", active, milestone, "c"), ["remove"]);
  assert.deepEqual(taskActions({ status: "todo", created_by_user_id: "c" }, "freelancer", { status: "pending_funding" }, milestone, "f"), []);
  assert.deepEqual(taskActions({ status: "todo", created_by_user_id: "c" }, "freelancer", active, { status: "draft" }, "f"), [], "no work before funding");
  assert.deepEqual(taskActions({ status: "todo" }, "freelancer", { status: "completed" }, milestone, "f"), []);
  assert.equal(canPlanTasks(active, { status: "released" }), false);
  assert.equal(canPlanTasks({ status: "pending_funding" }, { status: "draft" }), true);
});

test("task drafts need a short title and sensible hours", () => {
  assert.deepEqual(validateTaskDraft({ title: "  Wireframes ", hours: "6" }), { errors: {}, value: { title: "Wireframes", hours: 6 } });
  assert.ok(validateTaskDraft({ title: "x", hours: "" }).errors.title);
  assert.ok(validateTaskDraft({ title: "Wireframes", hours: "-2" }).errors.hours);
  assert.equal(validateTaskDraft({ title: "Wireframes", hours: "" }).value.hours, null);
});

test("the contract page shows the board, keeps it live and avoids global status classes", async () => {
  const page = await readFile(new URL("../public/goworkora/features/contracts/experience.js", import.meta.url), "utf8");
  assert.match(page, /\$\{panel\('board', board\)\}\$\{tabs\.some\(\(\[name\]\) => name === 'milestones'\) \? panel\('milestones', milestonesPanel\) : ''\}/, "the board comes before milestones");
  assert.match(page, /\[\['timesheet', 'Timesheet'\], \['board', 'Work board'\]/, "hourly contracts open on their timesheet");
  assert.match(page, /const CONTRACT_TABS = \[\['board', 'Work board'\], \['milestones', 'Milestones'\], \['activity', 'Activity'\], \['agreement', 'Agreement'\], \['details', 'Details'\]\];/);
  assert.match(page, /table: 'contract_tasks', filter: `contract_id=eq\.\$\{context\.contractId\}`/);
  assert.match(page, /export function unmountContractsExperience\(\) \{\n  stopBoardLive\(\);\n  layoutListeners\?\.abort\(\);/, "the subscription and page listeners end when the page unmounts");
  assert.doesNotMatch(page, /class="board-task \$\{/, "status classes like .in_progress are styled globally");
  assert.doesNotMatch(page, /data-milestone="\$\{esc\(milestone\.id\)\}" data-task/, "board buttons must not reuse the milestone state selector");
});
