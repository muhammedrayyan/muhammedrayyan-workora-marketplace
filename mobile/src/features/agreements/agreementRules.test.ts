import { safeMarketplaceError } from "@/api/errors";
import { readWebSource } from "@/features/settings/webSource.testutil";

import {
  CLIENT_LEGAL_KEYS,
  FREELANCER_LEGAL_KEYS,
  MERGE_FIELD_KEYS,
  NO_AGREEMENT,
  editedBodyFor,
  initialTemplateChoice,
  insertAtSelection,
  legalDetailsError,
  legalDetailsErrorMessage,
  legalForm,
  offerAgreementSelection,
  offerTemplateOptions,
  templateNote,
  unknownMergeFields,
  type OfferTemplate,
  type OfferTemplateList,
} from "./agreementRules";

declare const require: (name: string) => unknown;
declare const __dirname: string;
const fs = require("fs") as { readFileSync(path: string, encoding: "utf8"): string };
const path = require("path") as { join(...parts: string[]): string };
const migration = fs.readFileSync(path.join(__dirname, "../../../../supabase/migrations/20261201100000_contract_templates.sql"), "utf8");

const standard: OfferTemplate = { id: "std", name: "GoWorkora standard agreement", version: 3, is_system: true, body: "# Agreement\n\n1.1 {{client.legal_name}} hires {{freelancer.legal_name}}." };
const mine: OfferTemplate = { id: "t1", name: "Design work", version: 2, is_system: false, body: "Design for {{task.title}}" };
const list: OfferTemplateList = { default_template_id: "t1", can_edit_templates: true, templates: [standard, mine] };

describe("merge fields", () => {
  it("match the database and the website", () => {
    const sqlKeys = [...(migration.match(/function public\.agreement_merge_field_keys\(\)[\s\S]*?array\[([\s\S]*?)\]::text\[\]/)?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect([...MERGE_FIELD_KEYS].sort()).toEqual(sqlKeys.sort());
    const web = readWebSource("features/contracts/agreements.js");
    for (const key of MERGE_FIELD_KEYS) expect(web).toContain(`key: '${key}'`);
  });

  it("finds unknown fields like agreement_unknown_fields()", () => {
    expect(unknownMergeFields("Hi {{ client.legal_name }} and {{client.nickname}}, {{ }} {{client.nickname}} {{task.title}}")).toEqual(["", "client.nickname"]);
    expect(unknownMergeFields(null)).toEqual([]);
  });
});

describe("offer template picker", () => {
  it("lists templates, marks the default and ends with platform terms only", () => {
    expect(offerTemplateOptions(list)).toEqual([
      { value: "std", label: "GoWorkora standard agreement (GoWorkora standard)" },
      { value: "t1", label: "Design work · default" },
      { value: NO_AGREEMENT, label: "No written agreement — platform terms only" },
    ]);
  });

  it("preselects the default, falls back to the first template, then to none", () => {
    expect(initialTemplateChoice(list)).toBe("t1");
    expect(initialTemplateChoice({ ...list, default_template_id: "gone" })).toBe("std");
    expect(initialTemplateChoice({ ...list, templates: [] })).toBe(NO_AGREEMENT);
  });

  it("explains what the freelancer gets", () => {
    expect(templateNote(null, false)).toMatch(/Terms of Service only/);
    expect(templateNote(mine, true)).toBe("Your template · version 2 · edited for this offer. The freelancer must read and agree to it before accepting.");
    expect(templateNote(standard, false)).toMatch(/^GoWorkora standard agreement · version 3\./);
  });

  it("sends the saved template unless the text was changed", () => {
    expect(editedBodyFor(mine.body, mine)).toBeNull();
    expect(editedBodyFor(`${mine.body}!`, mine)).toBe(`${mine.body}!`);
    expect(offerAgreementSelection(mine, null)).toEqual({ templateId: "t1", body: null });
    expect(offerAgreementSelection(mine, "New {{task.title}}")).toEqual({ templateId: "t1", body: "New {{task.title}}" });
    expect(offerAgreementSelection(null, "ignored")).toEqual({ templateId: null, body: null });
  });

  it("refuses unknown merge fields, empty text and text over 100 KB", () => {
    expect(() => offerAgreementSelection(mine, "Hi {{client.nickname}}")).toThrow("Fix the unknown merge fields in the agreement first: {{client.nickname}}.");
    expect(() => offerAgreementSelection(mine, "   ")).toThrow(/agreement text is empty/);
    expect(() => offerAgreementSelection(mine, "é".repeat(51201))).toThrow(/longer than 100 KB/);
  });

  it("inserts a field at the caret or replaces the selection", () => {
    expect(insertAtSelection("Hello world", "{{x}}", { start: 6, end: 6 })).toEqual({ text: "Hello {{x}}world", caret: 11 });
    expect(insertAtSelection("Hello world", "{{x}}", { start: 6, end: 11 })).toEqual({ text: "Hello {{x}}", caret: 11 });
    expect(insertAtSelection("Hi", "{{x}}", null)).toEqual({ text: "Hi{{x}}", caret: 7 });
  });

  it("passes the database's agreement messages through instead of a generic offer error", () => {
    expect(safeMarketplaceError({ message: "Unknown merge fields: {{client.nickname}}" })).toBe("Unknown merge fields: {{client.nickname}}");
    expect(safeMarketplaceError({ message: "Choose one of your active templates or the GoWorkora standard agreement" })).toMatch(/^Choose one of your active templates/);
    expect(safeMarketplaceError({ message: "This application is no longer eligible for an offer" })).toMatch(/offer could not be sent/);
  });
});

describe("legal details", () => {
  it("uses the same fields as the save functions", () => {
    for (const key of [...FREELANCER_LEGAL_KEYS, ...CLIENT_LEGAL_KEYS]) expect(migration).toContain(`'${key}'`);
    expect(legalForm(FREELANCER_LEGAL_KEYS, { legal_name: "  Dana  ", tax_id: null })).toEqual({ legal_name: "Dana", business_name: "", tax_id: "", address: "", country_code: "" });
  });

  it("refuses braces, bad notice emails and over-long values", () => {
    expect(legalDetailsError({ legal_name: "Dana {{x}}" })).toBe("Legal details cannot contain {{ or }}.");
    expect(legalDetailsError({ notices_email: "not-an-email" })).toBe("Enter a valid email for legal notices.");
    expect(legalDetailsError({ notices_email: "legal@example.com", tax_id: "x".repeat(81) })).toBe("Shorten “Tax ID” to 80 characters or fewer.");
    expect(legalDetailsError({ legal_name: "Dana", notices_email: "" })).toBeNull();
  });

  it("maps database errors to plain words", () => {
    expect(legalDetailsErrorMessage({ message: "Only the account owner or a company administrator can change legal details" }, "x")).toMatch(/^Only the account owner/);
    expect(legalDetailsErrorMessage({ message: "Your company role cannot view contract templates" }, "x")).toMatch(/company role does not include agreements/);
    expect(legalDetailsErrorMessage({ message: "A freelancer account is required" }, "x")).toBe("Your account cannot make that change.");
    expect(legalDetailsErrorMessage({ message: "boom" }, "fallback")).toBe("fallback");
  });
});
