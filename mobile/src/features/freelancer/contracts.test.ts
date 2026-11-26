import * as webContracts from "../../../../public/goworkora/features/contracts/workflow.js";
import * as webWorkspace from "../../../../public/goworkora/features/freelancer/workspace.js";
import {
  contractActions,
  contractProgress,
  deliverableMimeType,
  deliverablePath,
  DELIVERABLE_MAX_BYTES,
  DELIVERABLE_MIME_TYPES,
  formatWorkDuration,
  milestoneActions,
  milestoneNextStep,
  statusLabel,
  validateSubmission,
  validateWorkDiaryEntry,
} from "./contracts";

const MILESTONE_STATUSES = ["draft", "awaiting_funding", "funded", "in_progress", "submitted", "revision_requested", "approved", "released", "refunded", "cancelled"];
const CONTRACT_STATUSES = ["pending_funding", "active", "paused", "completed", "cancelled", "disputed"];
const FUNDING = ["unfunded", "verified", "test", null];

describe("contract rules parity", () => {
  it("shares deliverable limits", () => {
    expect(DELIVERABLE_MAX_BYTES).toBe(webContracts.DELIVERABLE_MAX_BYTES);
    expect([...DELIVERABLE_MIME_TYPES]).toEqual([...webContracts.DELIVERABLE_MIME_TYPES]);
  });

  it("labels statuses", () => {
    for (const value of [...MILESTONE_STATUSES, "", null]) expect(statusLabel(value)).toBe(webContracts.statusLabel(value));
  });

  it("offers the same milestone and contract actions", () => {
    for (const role of ["client", "freelancer"] as const) {
      for (const contractStatus of CONTRACT_STATUSES) {
        expect(contractActions({ status: contractStatus }, role)).toEqual(webContracts.contractActions({ status: contractStatus }, role));
        for (const status of MILESTONE_STATUSES) {
          for (const funding_source of FUNDING) {
            const milestone = { status, funding_source };
            expect(milestoneActions(milestone, role, { status: contractStatus })).toEqual(webContracts.milestoneActions(milestone, role, { status: contractStatus }));
          }
        }
      }
    }
  });

  it("computes progress", () => {
    const rows = MILESTONE_STATUSES.map((status) => ({ status }));
    expect(contractProgress(rows)).toEqual(webContracts.contractProgress(rows));
    expect(contractProgress([])).toEqual(webContracts.contractProgress([]));
  });

  it("validates submissions", () => {
    const samples = [
      { message: "", file: null },
      { message: "Here it is", file: null },
      { message: "x".repeat(10001), file: null },
      { message: "", file: { name: "a.pdf", type: "application/pdf", size: 10 } },
      { message: "", file: { name: "a.exe", type: "application/x-msdownload", size: 10 } },
      { message: "", file: { name: "a.zip", type: "application/zip", size: DELIVERABLE_MAX_BYTES + 1 } },
      { message: "", file: { name: "a.txt", type: "text/plain", size: 0 } },
    ];
    for (const sample of samples) expect(validateSubmission(sample)).toEqual(webContracts.validateSubmission(sample));
  });

  it("shows the freelancer next step", () => {
    expect(milestoneNextStep({ status: "awaiting_funding" }, { status: "active" })?.strong).toBe("Next step:");
    expect(milestoneNextStep({ status: "submitted" }, { status: "active" })?.strong).toBe("Submitted for review.");
    expect(milestoneNextStep({ status: "submitted" }, { status: "disputed" })).toBeNull();
  });

  it("derives upload type and path like the web", () => {
    expect(deliverableMimeType("Report.PDF", null)).toBe("application/pdf");
    expect(deliverableMimeType("photo.jpg", "image/jpeg")).toBe("image/jpeg");
    expect(deliverableMimeType("notes.txt", "application/octet-stream")).toBe("text/plain");
    expect(deliverablePath("c", "m", "u", "id", "Final.Report.DOCX")).toBe("c/m/u/id.docx");
  });
});

describe("work diary parity", () => {
  it("formats durations", () => {
    for (const minutes of [0, 5, 60, 61, 135, -3, null]) expect(formatWorkDuration(minutes)).toBe(webWorkspace.formatWorkDuration(minutes));
  });

  it("validates entries", () => {
    const samples: { contractId: string; workDate: string; hours: string; memo: string }[] = [
      { contractId: "", workDate: "", hours: "", memo: "" },
      { contractId: "c", workDate: "2020-01-01", hours: "2", memo: "Built the thing" },
      { contractId: "c", workDate: "2999-01-01", hours: "25", memo: "ab" },
      { contractId: "", workDate: "", hours: "0", memo: "x".repeat(2001) },
    ];
    for (const sample of samples) expect(validateWorkDiaryEntry(sample)).toEqual(webWorkspace.validateWorkDiaryEntry(sample));
  });
});
