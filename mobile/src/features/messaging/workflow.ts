// Pure messaging rules, ported from public/goworkora/features/messaging/workflow.js
// (and the small helpers inside features/messaging/experience.js). Wording and
// limits are identical to the website; workflow.test.ts checks parity.

import { ACCOUNT_RESTRICTED_MESSAGE, isAccountRestrictionError, profileApprovalErrorMessage } from "@/api/errors";
import { formatDate } from "@/utils/format";

export const MESSAGE_PAGE_SIZE = 40;
export const MESSAGE_MAX_LENGTH = 5000;
export const MESSAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const MESSAGE_ATTACHMENT_LIMIT = 5;
export const MESSAGE_ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/** Document picker filter (web: the file input's accept list). */
export const MESSAGE_ATTACHMENT_PICKER_TYPES = [...MESSAGE_ATTACHMENT_TYPES];

/** Composer hint under the message box (web wording). */
export const MESSAGE_ATTACHMENT_HINT = "PDF, Office, text, JPG, PNG or WebP · 10 MB per file";

export type DraftFile = { name: string; type: string; size: number };
export type DraftErrors = { message?: string; files?: string };

export function validateMessageDraft(body: string, files: DraftFile[] = []): DraftErrors {
  const errors: DraftErrors = {};
  const text = String(body || "").trim();
  if (!text && files.length === 0) errors.message = "Enter a message or attach a file.";
  if (text.length > MESSAGE_MAX_LENGTH) errors.message = `Keep messages under ${MESSAGE_MAX_LENGTH.toLocaleString()} characters.`;
  if (files.length > MESSAGE_ATTACHMENT_LIMIT) errors.files = `Attach no more than ${MESSAGE_ATTACHMENT_LIMIT} files at once.`;
  const invalid = files.find((file) => !MESSAGE_ATTACHMENT_TYPES.has(file.type));
  const oversized = files.find((file) => file.size > MESSAGE_ATTACHMENT_MAX_BYTES);
  const empty = files.find((file) => file.size <= 0);
  if (invalid) errors.files = `${invalid.name || "That file"} is not a supported file type.`;
  else if (oversized) errors.files = `${oversized.name || "That file"} is larger than 10 MB.`;
  else if (empty) errors.files = `${empty.name || "That file"} is empty.`;
  return errors;
}

/** web: safeMessagingError (approval → restriction → permission → domain → network → fallback). */
export function safeMessagingError(error: unknown, fallback = "That action could not be completed. Please try again."): string {
  const message = String((error as { message?: unknown } | null)?.message ?? error ?? "");
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/not authorized|permission denied|row-level security|42501|cannot send/i.test(message)) return "You do not have permission to use this conversation.";
  if (/suspended|active GoWorkora account|participant is unavailable/i.test(message)) return "Messaging is unavailable for this account right now.";
  if (/too long|at most five|attachment|MIME|file type|10 MB/i.test(message)) return "Check the message and attachments, then try again.";
  if (/not found/i.test(message)) return "This conversation is no longer available.";
  if (/network|fetch|connection/i.test(message)) return "The connection was interrupted. Check your internet connection and try again.";
  return fallback;
}

export type MessageAttachment = {
  file_path: string;
  file_name: string;
  content_type?: string | null;
  size_bytes?: number | null;
};

/** list_conversation_messages() row (+ local optimistic flags). */
export type ConversationMessage = {
  message_id: string;
  id?: string;
  sender_user_id: string | null;
  sender_display_name?: string | null;
  sender_avatar_path?: string | null;
  body: string | null;
  message_type?: string | null;
  reply_to_message_id?: string | null;
  client_generated_id?: string | null;
  created_at: string;
  attachments?: MessageAttachment[] | null;
  optimistic?: boolean;
  failed?: boolean;
};

export function messageKey(message: Partial<ConversationMessage>): string {
  return String(message.message_id || message.id || message.client_generated_id || "");
}

export function mergeMessages<T extends Partial<ConversationMessage>>(current: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>();
  for (const message of [...current, ...incoming]) {
    const key = message.message_id || message.id || message.client_generated_id;
    if (!key) continue;
    byId.set(key, { ...(byId.get(key) || {}), ...message });
  }
  return [...byId.values()].sort((left, right) => {
    const compared = new Date(String(left.created_at)).getTime() - new Date(String(right.created_at)).getTime();
    return compared || String(left.message_id || left.id).localeCompare(String(right.message_id || right.id));
  });
}

/** Offer and contract notes are written by the platform, not by a participant. */
export function isSystemMessage(message: { message_type?: string | null } | null | undefined): boolean {
  return message?.message_type === "system";
}

export const SYSTEM_AUTHOR_LABEL = "GoWorkora update";

/** Who to show as the author: "You", the sender's name, or a neutral system label. */
export function messageAuthorLabel(
  message: { message_type?: string | null; sender_user_id?: string | null; sender_display_name?: string | null } | null | undefined,
  currentUserId: string | null | undefined,
): string {
  if (isSystemMessage(message)) return SYSTEM_AUTHOR_LABEL;
  if (message?.sender_user_id && message.sender_user_id === currentUserId) return "You";
  return String(message?.sender_display_name || "GoWorkora member");
}

/** "Today", "Yesterday" or a medium date (web: groupMessageDate). */
export function groupMessageDate(value: string | number | Date, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const messageDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const difference = Math.round((today.getTime() - messageDay.getTime()) / 86400000);
  if (difference === 0) return "Today";
  if (difference === 1) return "Yesterday";
  return formatDate(date);
}

export function safeAttachmentName(name: string | null | undefined): string {
  const cleaned = String(name || "attachment")
    .normalize("NFKC")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return cleaned || "attachment";
}

/** web: formatFileSize in messaging (always one decimal for MB, "0 B" for empty). */
export function formatMessageFileSize(bytes: unknown): string {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export type PreviewKind = "image" | "pdf" | "text" | "unsupported";

export function attachmentPreviewKind(contentType: string | null | undefined, fileName = ""): PreviewKind {
  const type = String(contentType || "").toLocaleLowerCase();
  const extension = String(fileName || "").toLocaleLowerCase().split(".").pop() ?? "";
  if (type.startsWith("image/") || ["jpg", "jpeg", "png", "webp"].includes(extension)) return "image";
  if (type === "application/pdf" || extension === "pdf") return "pdf";
  if (type.startsWith("text/") || extension === "txt") return "text";
  return "unsupported";
}

/** Short label in the attachment's icon tile (web: fileIcon). */
export function attachmentBadge(kind: PreviewKind): string {
  return kind === "image" ? "IMG" : kind === "pdf" ? "PDF" : kind === "text" ? "TXT" : "DOC";
}

/** list_user_conversations() row. */
export type ConversationSummary = {
  conversation_id: string;
  subject: string | null;
  conversation_type: string | null;
  conversation_status?: string | null;
  job_id?: string | null;
  proposal_id?: string | null;
  contract_id?: string | null;
  invitation_id?: string | null;
  related_url?: string | null;
  other_user_id?: string | null;
  other_display_name: string | null;
  other_avatar_path?: string | null;
  other_account_status?: string | null;
  last_message_body?: string | null;
  last_message_type?: string | null;
  last_message_sender_id?: string | null;
  last_message_created_at?: string | null;
  unread_count?: number | string | null;
  muted?: boolean | null;
  updated_at?: string | null;
};

export type InboxFilter = "all" | "unread" | "favorites";

export function filterConversations(
  conversations: ConversationSummary[] | null | undefined,
  { query = "", filter = "all", favoriteIds = new Set<string>() }: { query?: string; filter?: InboxFilter; favoriteIds?: Set<string> } = {},
): ConversationSummary[] {
  const normalizedQuery = String(query || "").trim().toLocaleLowerCase();
  return (Array.isArray(conversations) ? conversations : []).filter((conversation) => {
    if (filter === "unread" && Number(conversation.unread_count || 0) <= 0) return false;
    if (filter === "favorites" && !favoriteIds.has(conversation.conversation_id)) return false;
    if (!normalizedQuery) return true;
    return [conversation.other_display_name, conversation.subject, conversation.last_message_body, conversation.conversation_type].some((value) =>
      String(value || "").toLocaleLowerCase().includes(normalizedQuery),
    );
  });
}

export type SearchResult = Pick<ConversationMessage, "message_id" | "sender_user_id" | "sender_display_name" | "message_type" | "body" | "created_at">;

/** Fallback when search_conversation_messages is unavailable (web: searchLoadedMessages). */
export function searchLoadedMessages(messages: ConversationMessage[] | null | undefined, query: string): SearchResult[] {
  const normalizedQuery = String(query || "").trim().toLocaleLowerCase();
  if (normalizedQuery.length < 2) return [];
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => String(message.body || "").toLocaleLowerCase().includes(normalizedQuery))
    .map((message) => ({
      message_id: message.message_id || String(message.id || ""),
      sender_user_id: message.sender_user_id,
      sender_display_name: message.sender_display_name,
      message_type: message.message_type,
      body: message.body,
      created_at: message.created_at,
    }));
}

const LEGACY_APP_DESTINATIONS = new Set([
  "top", "account", "talent", "freelancers", "jobs", "proposals", "dashboard", "onboarding", "invitations",
  "company", "contracts", "reviews", "disputes", "messages", "notifications", "payments", "gosparks", "admin",
]);

/**
 * Website path for a conversation's related_url ("#contracts/<id>",
 * "#jobs/<slug>"), using the same allow-list as shared/security.js
 * safeLegacyAppHash. Null when the link is not one we trust.
 */
export function relatedWorkPath(relatedUrl: string | null | undefined): string | null {
  const value = String(relatedUrl || "");
  if (!value || value.length > 2048) return null;
  if (!/^#[A-Za-z0-9][A-Za-z0-9_/?=&.%+-]*$/.test(value)) return null;
  const destination = value.slice(1).split(/[/?]/, 1)[0] ?? "";
  if (!LEGACY_APP_DESTINATIONS.has(destination) || destination === "admin") return null;
  return `/app/${value.slice(1)}`;
}

/** Steps for the "Activity timeline" in conversation details (web: conversationTimeline). */
export function conversationTimeline(active: ConversationSummary, latestMessageAt: string | null, relative: (value: string) => string): [string, string][] {
  const steps: [string, string][] = [];
  if (active.invitation_id) steps.push(["Invitation connected", "This conversation is linked to a talent invitation."]);
  if (active.proposal_id) steps.push(["Proposal connected", "Proposal context is available to permitted participants."]);
  if (active.contract_id) steps.push(["Contract workspace", "This conversation is linked to an active contract record."]);
  if (active.job_id && !active.proposal_id && !active.invitation_id) steps.push(["Task conversation", "The discussion is connected to a GoWorkora opportunity."]);
  if (latestMessageAt) steps.push(["Conversation active", `Latest message ${relative(latestMessageAt)}.`]);
  if (!steps.length) steps.push(["Private conversation", "Only approved conversation members can read and reply."]);
  return steps;
}

/** Report reasons offered for a message (web: reportModal in features/messaging/experience.js). */
export const MESSAGE_REPORT_REASONS = [
  { value: "spam", label: "Spam" },
  { value: "harassment", label: "Harassment" },
  { value: "fraud", label: "Fraud or payment request" },
  { value: "unsafe_content", label: "Unsafe content" },
  { value: "other", label: "Other" },
] as const;
export type MessageReportReason = (typeof MESSAGE_REPORT_REASONS)[number]["value"];
export const MESSAGE_REPORT_DETAILS_MAX = 1000;

export const PARTICIPANT_UNAVAILABLE =
  "This participant is unavailable. Existing messages remain visible, but new messages are disabled.";
