import assert from "node:assert/strict";
import test from "node:test";

import { serverMessage, taskWording } from "../public/goworkora/shared/server-text.js";
import { profileApprovalErrorMessage } from "../public/goworkora/shared/profile-review.js";
import { talentRequestErrorMessage } from "../public/goworkora/shared/founding-beta.js";
import { safeContractError } from "../public/goworkora/features/contracts/workflow.js";
import { agreementError } from "../public/goworkora/features/contracts/agreements.js";
import { deliveryFunctionError } from "../public/goworkora/features/contracts/verified-delivery.js";

test("server messages say task instead of job, keeping capitalisation", () => {
  assert.equal(taskWording("This job is no longer open for hiring"), "This task is no longer open for hiring");
  assert.equal(taskWording("You cannot apply to your own job"), "You cannot apply to your own task");
  assert.equal(taskWording("Job not found"), "Task not found");
  assert.equal(taskWording("Jobs may only be filled by atomic proposal acceptance"), "Tasks may only be filled by atomic proposal acceptance");
  assert.equal(taskWording("Your company role cannot create jobs"), "Your company role cannot create tasks");
  assert.equal(taskWording("JOB CLOSED"), "TASK CLOSED");
  assert.equal(taskWording("Say who or which job the report is about."), "Say who or which task the report is about.");
});

test("only whole words change", () => {
  assert.equal(taskWording("Jobseekers and the jobless stay"), "Jobseekers and the jobless stay");
  assert.equal(taskWording("save_client_job failed"), "save_client_job failed");
  assert.equal(taskWording("job-board and job_id stay"), "job-board and job_id stay");
  assert.equal(taskWording("The job's owner"), "The task's owner");
});

test("web addresses keep their /jobs/ paths", () => {
  assert.equal(taskWording("See https://goworkora.com/jobs/abc for the job"), "See https://goworkora.com/jobs/abc for the task");
  assert.equal(taskWording("Open /app/jobs/new to post a job"), "Open /app/jobs/new to post a task");
  assert.equal(taskWording("www.example.com/job is the job page"), "www.example.com/job is the task page");
});

test("empty and non-string values are safe", () => {
  assert.equal(taskWording(null), "");
  assert.equal(taskWording(undefined), "");
  assert.equal(taskWording(42), "42");
  assert.equal(serverMessage(null, "Fallback"), "Fallback");
  assert.equal(serverMessage({ message: "  " }, "Fallback"), "Fallback");
  assert.equal(serverMessage({ message: "This job requires an active invitation" }), "This task requires an active invitation");
  assert.equal(serverMessage("Job was not found"), "Task was not found");
});

test("helpers that pass server text through reword it", async () => {
  assert.equal(profileApprovalErrorMessage({ message: "Your profile needs to be approved before you can apply to a job." }), "Your profile needs to be approved before you can apply to a task.");
  assert.equal(talentRequestErrorMessage({ code: "P0001", message: "Describe the job in at least 20 characters." }), "Describe the task in at least 20 characters.");
  assert.equal(safeContractError({ message: "Milestones would total more than the contract value for this job" }), "Milestones would total more than the contract value for this task");
  assert.equal(agreementError({ message: "This template is used by a job offer and cannot be deleted" }), "This template is used by a task offer and cannot be deleted");
  const reply = { context: { json: async () => ({ message: "The job brief is missing" }) } };
  assert.equal(await deliveryFunctionError(reply, "fallback"), "The task brief is missing");
});
