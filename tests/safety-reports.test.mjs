import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { REPORT_CATEGORIES, reportErrorMessage, validateReport } from "../public/goworkora/shared/report-dialog.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("report categories match the database list", async () => {
  const migration = await read("supabase/migrations/20261126220000_member_safety_reports.sql");
  for (const [key] of REPORT_CATEGORIES) assert.ok(migration.includes(`'${key}'`), key);
  assert.equal(REPORT_CATEGORIES.length, 6);
});

test("report validation mirrors the database rules", () => {
  const ok = { category: "harassment", details: "The client sent abusive messages after I asked about scope.", evidenceUrl: "" };
  assert.equal(validateReport(ok), "");
  assert.match(validateReport({ ...ok, category: "" }), /Choose what kind/);
  assert.match(validateReport({ ...ok, details: "too short" }), /20 to 2000/);
  assert.match(validateReport({ ...ok, details: "x".repeat(2001) }), /20 to 2000/);
  assert.match(validateReport({ ...ok, evidenceUrl: "javascript:alert(1)" }), /https:\/\//);
  assert.equal(validateReport({ ...ok, evidenceUrl: "https://example.com/a.png" }), "");
});

test("report errors are explained in plain words", () => {
  assert.match(reportErrorMessage({ message: "x", hint: "report_duplicate" }), /already reported/);
  assert.match(reportErrorMessage({ message: "x", hint: "report_rate_limited" }), /maximum number of reports/);
  assert.match(reportErrorMessage({ message: "You cannot report yourself" }), /cannot report yourself/);
});

test("report buttons are wired on profiles and job pages; contact form prefills members", async () => {
  const jobs = await read("public/goworkora/features/jobs/experience.js");
  assert.ok(jobs.includes("subjectType:'job',subjectId:job.id"));
  assert.ok(jobs.includes("subjectType:'job_client',subjectId:job.id"));
  assert.ok(jobs.includes("job.client_user_id!==user.id"));
  const profile = await read("public/goworkora/features/profile/experience.js");
  assert.ok(profile.includes("subjectType:'freelancer',subjectId:data.user_id"));
  assert.ok(profile.includes("data.user_id!==user.id"));
  const pages = await read("public/goworkora/pages/public-pages.js");
  assert.ok(pages.includes("prefillContactForm(form, supabase)"));
  const legal = await read("public/goworkora/pages/legal-content.js");
  assert.ok(legal.includes("Report button on the message, profile or task involved"));
});
