import { readWebSource } from "@/features/settings/webSource.testutil";
import * as web from "../../../public/goworkora/pages/support-requests.js";

import {
  SUPPORT_CATEGORIES,
  attachmentDisplayName,
  canReplyToSupportRequest,
  safeSupportFileName,
  supportStatusHint,
  supportStatusLabel,
  validateSupportAttachment,
  validateSupportReply,
  validateSupportRequest,
} from "./support";

jest.mock("@/lib/supabase", () => ({ supabase: {} }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000000" }));
jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-image-picker", () => ({}));

const accountPages = readWebSource("pages/account-pages.js");

describe("support helpers (parity with pages/support-requests.js)", () => {
  it.each(["submitted", "in_progress", "waiting_for_user", "resolved", "closed", "needs_triage", "", null, undefined])("status %p", (status) => {
    expect(supportStatusLabel(status)).toBe(web.supportStatusLabel(status));
    expect(supportStatusHint(status)).toBe(web.supportStatusHint(status));
  });

  it.each([
    { attachment_name: "Invoice March.pdf", attachment_path: "u/0f8a2c1e-1111-4222-8333-444455556666.pdf" },
    { attachment_name: "", attachment_path: "u/0f8a2c1e-1111-4222-8333-444455556666.PDF" },
    { attachment_name: null, attachment_path: "u/screenshot.png" },
    { attachment_name: null, attachment_path: "u/noext" },
    { attachment_name: null, attachment_path: null },
    null,
  ])("attachment name %p", (request) => {
    expect(attachmentDisplayName(request)).toBe(web.attachmentDisplayName(request));
  });

  it.each(["Report.pdf", "  a/b\\c.txt ", "\u0007bell.png", "", "x".repeat(200) + ".jpeg", "y".repeat(400)])("safe file name %p", (name) => {
    expect(safeSupportFileName(name)).toBe(web.safeSupportFileName(name));
  });

  it.each([null, { status: "closed" }, { status: "resolved" }, { status: "submitted" }])("can reply %p", (request) => {
    expect(canReplyToSupportRequest(request)).toBe(web.canReplyToSupportRequest(request));
  });

  it("offers the same categories as the web form", () => {
    for (const { value, label } of SUPPORT_CATEGORIES) expect(accountPages).toContain(`<option value="${value}">${label}</option>`);
  });
});

describe("support form rules", () => {
  const valid = { category: "technical", subject: "App crashes", description: "The app closes when I open messages.", relatedReference: "", attachment: null };

  it("accepts a valid request and enforces the web limits", () => {
    expect(validateSupportRequest(valid)).toBe("");
    expect(validateSupportRequest({ ...valid, subject: "Hey" })).toMatch(/5 to 180/);
    expect(validateSupportRequest({ ...valid, description: "Too short" })).toMatch(/20 to 10,000/);
  });

  it("checks attachment size and type like the web", () => {
    expect(validateSupportAttachment({ name: "a.pdf", type: "application/pdf", size: 1000 })).toBe("");
    expect(validateSupportAttachment({ name: "a.pdf", type: "application/pdf", size: 11 * 1024 * 1024 })).toBe("The attachment must be no larger than 10 MB.");
    expect(validateSupportAttachment({ name: "a.docx", type: "application/msword", size: 10 })).toBe("Choose a valid PDF, TXT, JPG, PNG or WebP attachment.");
    expect(validateSupportAttachment({ name: "a.png", type: "image/jpeg", size: 10 })).toBe("Choose a valid PDF, TXT, JPG, PNG or WebP attachment.");
    expect(accountPages).toContain("The attachment must be no larger than 10 MB.");
    expect(accountPages).toContain("Choose a valid PDF, TXT, JPG, PNG or WebP attachment.");
  });

  it("limits replies to 2–4000 characters", () => {
    expect(validateSupportReply("ok")).toBe("");
    expect(validateSupportReply(" ")).not.toBe("");
    expect(validateSupportReply("x".repeat(4001))).not.toBe("");
  });
});
