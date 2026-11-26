import * as web from "../../../../public/goworkora/features/messaging/workflow.js";
import * as webSecurity from "../../../../public/goworkora/shared/security.js";

import {
  MESSAGE_ATTACHMENT_LIMIT,
  MESSAGE_ATTACHMENT_MAX_BYTES,
  MESSAGE_ATTACHMENT_TYPES,
  MESSAGE_MAX_LENGTH,
  MESSAGE_PAGE_SIZE,
  attachmentPreviewKind,
  conversationTimeline,
  filterConversations,
  formatMessageFileSize,
  groupMessageDate,
  isSystemMessage,
  mergeMessages,
  messageAuthorLabel,
  relatedWorkPath,
  safeAttachmentName,
  safeMessagingError,
  searchLoadedMessages,
  validateMessageDraft,
  type ConversationMessage,
  type ConversationSummary,
} from "./workflow";

const pdf = { name: "brief.pdf", type: "application/pdf", size: 2048 };

describe("messaging rules match the website", () => {
  it("uses the same limits", () => {
    expect(MESSAGE_PAGE_SIZE).toBe(web.MESSAGE_PAGE_SIZE);
    expect(MESSAGE_MAX_LENGTH).toBe(web.MESSAGE_MAX_LENGTH);
    expect(MESSAGE_ATTACHMENT_MAX_BYTES).toBe(web.MESSAGE_ATTACHMENT_MAX_BYTES);
    expect(MESSAGE_ATTACHMENT_LIMIT).toBe(web.MESSAGE_ATTACHMENT_LIMIT);
    expect([...MESSAGE_ATTACHMENT_TYPES].sort()).toEqual([...web.MESSAGE_ATTACHMENT_TYPES].sort());
  });

  it.each([
    ["", []],
    ["   ", []],
    ["hello", []],
    ["x".repeat(5001), []],
    ["", [pdf]],
    ["hi", [{ name: "a.exe", type: "application/x-msdownload", size: 10 }]],
    ["hi", [{ name: "big.png", type: "image/png", size: 11 * 1024 * 1024 }]],
    ["hi", [{ name: "empty.txt", type: "text/plain", size: 0 }]],
    ["hi", [pdf, pdf, pdf, pdf, pdf, pdf]],
    ["hi", [{ name: "", type: "image/gif", size: 5 }]],
  ])("validateMessageDraft(%j, files)", (body, files) => {
    expect(validateMessageDraft(body, files)).toEqual(web.validateMessageDraft(body, files));
  });

  it.each([
    "permission denied for table messages",
    "new row violates row-level security policy",
    "Sender cannot send to this conversation",
    "Your account action is currently restricted",
    "Your profile needs to be approved before you can send messages.",
    "Recipient participant is unavailable",
    "Attachment MIME type not allowed",
    "Conversation not found",
    "Failed to fetch",
    "something odd",
  ])("safeMessagingError(%j)", (message) => {
    expect(safeMessagingError({ message })).toBe(web.safeMessagingError({ message }));
    expect(safeMessagingError({ message }, "Custom fallback")).toBe(web.safeMessagingError({ message }, "Custom fallback"));
  });

  it("merges and orders messages the same way", () => {
    const current = [
      { message_id: "b", created_at: "2026-01-02T10:00:00Z", body: "two" },
      { message_id: "a", created_at: "2026-01-01T10:00:00Z", body: "one" },
    ];
    const incoming = [
      { message_id: "b", created_at: "2026-01-02T10:00:00Z", body: "two (edited)" },
      { message_id: "c", created_at: "2026-01-02T10:00:00Z", body: "same time" },
      { client_generated_id: "tmp", created_at: "2026-01-03T10:00:00Z", body: "pending" },
      { created_at: "2026-01-03T10:00:00Z", body: "no key" },
    ];
    expect(mergeMessages<Partial<ConversationMessage>>(current, incoming)).toEqual(web.mergeMessages(current, incoming));
  });

  it("labels authors and system notes", () => {
    const rows = [
      { message_type: "system", sender_user_id: "u1", sender_display_name: "Ada" },
      { message_type: "text", sender_user_id: "u1", sender_display_name: "Ada" },
      { message_type: "text", sender_user_id: "u2", sender_display_name: "Grace" },
      { message_type: "text", sender_user_id: "u2", sender_display_name: "" },
    ];
    for (const row of rows) {
      expect(messageAuthorLabel(row, "u1")).toBe(web.messageAuthorLabel(row, "u1"));
      expect(isSystemMessage(row)).toBe(web.isSystemMessage(row));
    }
    expect(messageAuthorLabel(rows[0], "u1")).toBe("GoWorkora update");
  });

  it("groups days as Today / Yesterday", () => {
    const now = new Date(2026, 10, 26, 15, 0, 0);
    for (const value of [new Date(2026, 10, 26, 1, 0), new Date(2026, 10, 25, 23, 59), "not a date"]) {
      expect(groupMessageDate(value as Date, now)).toBe(web.groupMessageDate(value, now));
    }
    expect(groupMessageDate(new Date(2026, 9, 1), now)).not.toBe("Today");
  });

  it("cleans attachment names, sizes and preview kinds", () => {
    for (const name of ["My CV (final).pdf", "../../etc/passwd", "😀.png", "", "a".repeat(200) + ".txt"]) {
      expect(safeAttachmentName(name)).toBe(web.safeAttachmentName(name));
    }
    for (const size of [0, 500, 2048, 5 * 1024 * 1024 + 3]) {
      expect(formatMessageFileSize(size)).toBe(web.formatFileSize(size));
    }
    const cases: [string, string][] = [
      ["image/png", "a.png"],
      ["", "photo.JPG"],
      ["application/pdf", "x"],
      ["text/plain", "notes"],
      ["application/msword", "cv.doc"],
    ];
    for (const [type, name] of cases) expect(attachmentPreviewKind(type, name)).toBe(web.attachmentPreviewKind(type, name));
  });

  it("filters the inbox the same way", () => {
    const rows = [
      { conversation_id: "1", other_display_name: "Ada Lovelace", subject: "Dashboard", last_message_body: "Hi", conversation_type: "job", unread_count: 2 },
      { conversation_id: "2", other_display_name: "Grace Hopper", subject: "Compiler", last_message_body: "Thanks", conversation_type: "contract", unread_count: 0 },
    ] as ConversationSummary[];
    const favoriteIds = new Set(["2"]);
    for (const options of [{}, { filter: "unread" as const }, { filter: "favorites" as const, favoriteIds }, { query: "comp" }, { query: "  ADA " }]) {
      expect(filterConversations(rows, options)).toEqual(web.filterConversations(rows, options));
    }
  });

  it("searches loaded messages the same way", () => {
    const rows = [
      { message_id: "1", sender_user_id: "u1", body: "Invoice attached", created_at: "2026-01-01T00:00:00Z" },
      { message_id: "2", sender_user_id: "u2", body: "thanks", created_at: "2026-01-02T00:00:00Z" },
    ] as ConversationMessage[];
    for (const query of ["", "i", "invoice", "THANKS"]) expect(searchLoadedMessages(rows, query)).toEqual(web.searchLoadedMessages(rows, query));
  });

  it("only links related work the website trusts", () => {
    for (const value of ["#contracts/abc-123", "#jobs/my-job-slug", "#admin/users", "javascript:alert(1)", "#unknown/x", "", "https://evil.example"]) {
      const trusted = Boolean(value) && webSecurity.safeLegacyAppHash(value, "") === value && !value.startsWith("#admin");
      expect(relatedWorkPath(value) !== null).toBe(trusted);
    }
    expect(relatedWorkPath("#contracts/abc-123")).toBe("/app/contracts/abc-123");
  });

  it("builds the activity timeline", () => {
    const relative = () => "5 minutes ago";
    expect(conversationTimeline({ conversation_id: "1", subject: null, conversation_type: "contract", other_display_name: "Ada", contract_id: "c" }, "2026-01-01", relative)).toEqual([
      ["Contract workspace", "This conversation is linked to an active contract record."],
      ["Conversation active", "Latest message 5 minutes ago."],
    ]);
    expect(conversationTimeline({ conversation_id: "1", subject: null, conversation_type: "direct", other_display_name: "Ada" }, null, relative)).toEqual([
      ["Private conversation", "Only approved conversation members can read and reply."],
    ]);
  });
});
