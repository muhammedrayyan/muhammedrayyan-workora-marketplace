import { taskWording } from "./taskWording";

describe("taskWording (website shared/server-text.js)", () => {
  it("rewords whole words and keeps capitalisation", () => {
    expect(taskWording("This job is closed. Jobs you saved stay. JOB")).toBe("This task is closed. Tasks you saved stay. TASK");
    expect(taskWording("Your profile needs to be approved before you can publish jobs.")).toBe("Your profile needs to be approved before you can publish tasks.");
    expect(taskWording("job,job")).toBe("task,task");
  });

  it("leaves code names, longer words and addresses alone", () => {
    expect(taskWording("save_client_job failed for jobseekers and full-job")).toBe("save_client_job failed for jobseekers and full-job");
    expect(taskWording("See https://goworkora.com/jobs/x or /jobs/y for the job")).toBe("See https://goworkora.com/jobs/x or /jobs/y for the task");
    expect(taskWording(null)).toBe("");
  });
});
