// Messaging — the same RPCs, storage bucket and path scheme as the website's
// features/messaging/experience.js:
//   list_user_conversations, list_conversation_favorites, set_conversation_favorite,
//   resolve_conversation_id, list_conversation_messages, mark_conversation_read,
//   send_conversation_message, search_conversation_messages,
//   report_conversation_message; storage bucket "message-attachments" at
//   <conversation_id>/<user_id>/<uuid>-<safe name>.
// Merged duplicate threads are hidden by list_user_conversations itself
// (merged_into_conversation_id is null); unread_count is the same per-thread
// count get_unread_counts() totals.

import * as Crypto from "expo-crypto";

import {
  MESSAGE_PAGE_SIZE,
  safeAttachmentName,
  safeMessagingError,
  type ConversationMessage,
  type ConversationSummary,
  type MessageAttachment,
  type MessageReportReason,
  type SearchResult,
} from "@/features/messaging/workflow";
import { readFileBody, type PickedFile } from "@/lib/files";
import { supabase } from "@/lib/supabase";

import { ApiError } from "./errors";

export const MESSAGE_ATTACHMENTS_BUCKET = "message-attachments";
export const ATTACHMENT_UNAVAILABLE = "This attachment is unavailable or you no longer have access.";

/** ApiError whose message uses the messaging wording (web: safeMessagingError). */
export function messagingError(cause: unknown, fallback?: string): ApiError {
  const error = new ApiError(cause);
  error.message = safeMessagingError(cause, fallback);
  return error;
}

/** PGRST202 / "function … does not exist" (web: missingWorkspaceFunction). */
export function isMissingFunction(error: unknown): boolean {
  const text = `${(error as { code?: string } | null)?.code ?? ""} ${(error as { message?: string } | null)?.message ?? ""}`;
  return /PGRST202|42883|schema cache|does not exist|could not find the function/i.test(text);
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const { data, error } = await supabase.rpc("list_user_conversations", { p_limit: 30, p_offset: 0 });
  if (error) throw messagingError(error, "Conversations could not be loaded. Pull to refresh and try again.");
  return (data ?? []) as ConversationSummary[];
}

/** Conversation ids the member starred. An older database without favourites returns an empty set. */
export async function listFavoriteConversationIds(): Promise<Set<string>> {
  const { data, error } = await supabase.rpc("list_conversation_favorites");
  if (error) {
    if (isMissingFunction(error)) return new Set();
    throw messagingError(error);
  }
  return new Set(((data ?? []) as { conversation_id: string }[]).map((item) => item.conversation_id));
}

export async function setConversationFavorite(conversationId: string, favorite: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_conversation_favorite", { p_conversation_id: conversationId, p_is_favorite: favorite });
  if (error) throw messagingError(error, "That conversation could not be updated.");
}

/** start_contract_conversation — the contract's thread, created if needed (web: "Open conversation" on a contract). */
export async function startContractConversation(contractId: string): Promise<string> {
  const { data, error } = await supabase.rpc("start_contract_conversation", { p_contract_id: contractId });
  if (error) throw new ApiError(error, "We couldn’t open the conversation. Try again.");
  return String(data ?? "");
}

/** Old links can point at a duplicate thread that was merged; returns the thread that now holds its messages. */
export async function resolveConversationId(conversationId: string): Promise<string> {
  const { data } = await supabase.rpc("resolve_conversation_id", { p_conversation_id: conversationId });
  return typeof data === "string" && data ? data : conversationId;
}

export type MessagePage = { messages: ConversationMessage[]; hasOlder: boolean };

/** One page, oldest first. `before` = created_at of the oldest loaded message. */
export async function listConversationMessages(conversationId: string, before: string | null = null): Promise<MessagePage> {
  const { data, error } = await supabase.rpc("list_conversation_messages", {
    p_conversation_id: conversationId,
    p_before: before,
    p_limit: MESSAGE_PAGE_SIZE,
  });
  if (error) throw messagingError(error, "Messages could not be loaded. Pull to refresh and try again.");
  const rows = (data ?? []) as ConversationMessage[];
  return {
    messages: [...rows].reverse().map((row) => ({ ...row, attachments: Array.isArray(row.attachments) ? row.attachments : [] })),
    hasOlder: rows.length === MESSAGE_PAGE_SIZE,
  };
}

/** Marks the thread read. Never throws: a failed mark only leaves the badge until the next refresh. */
export async function markConversationRead(conversationId: string): Promise<void> {
  await supabase.rpc("mark_conversation_read", { p_conversation_id: conversationId });
}

export function attachmentPath(conversationId: string, userId: string, fileName: string): string {
  return `${conversationId}/${userId}/${Crypto.randomUUID()}-${safeAttachmentName(fileName)}`;
}

export type SendMessageInput = {
  conversationId: string;
  userId: string;
  body: string;
  files: PickedFile[];
  clientGeneratedId: string;
  /** 0–100 across all files (web: "Uploading attachments… N%"). */
  onProgress?: (percent: number) => void;
};

/**
 * Uploads attachments (private bucket, no upsert) and sends the message with
 * send_conversation_message. If sending fails, uploaded files are removed again.
 */
export async function sendConversationMessage({ conversationId, userId, body, files, clientGeneratedId, onProgress }: SendMessageInput): Promise<string> {
  const paths: string[] = [];
  try {
    const uploaded: MessageAttachment[] = [];
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!;
      const path = attachmentPath(conversationId, userId, file.name);
      const bytes = await readFileBody(file);
      const { error } = await supabase.storage.from(MESSAGE_ATTACHMENTS_BUCKET).upload(path, bytes, { contentType: file.type, upsert: false });
      if (error) throw new Error("Attachment upload failed.");
      paths.push(path);
      uploaded.push({ file_path: path, file_name: file.name, content_type: file.type, size_bytes: file.size || bytes.byteLength });
      onProgress?.(Math.round(((index + 1) / files.length) * 100));
    }
    const { data, error } = await supabase.rpc("send_conversation_message", {
      p_conversation_id: conversationId,
      p_body: body,
      p_client_generated_id: clientGeneratedId,
      p_reply_to_message_id: null,
      p_attachments: uploaded,
    });
    if (error) throw error;
    return String(data ?? "");
  } catch (cause) {
    if (paths.length) await supabase.storage.from(MESSAGE_ATTACHMENTS_BUCKET).remove(paths);
    throw messagingError(cause, "The message was not sent. Restore the draft and try again.");
  }
}

/** Five-minute signed URL; `downloadName` makes the browser save it with the original file name. */
export async function attachmentSignedUrl(path: string, downloadName?: string): Promise<string> {
  const bucket = supabase.storage.from(MESSAGE_ATTACHMENTS_BUCKET);
  const response = downloadName ? await bucket.createSignedUrl(path, 300, { download: downloadName }) : await bucket.createSignedUrl(path, 300);
  if (response.error || !response.data?.signedUrl) throw new ApiError(response.error ?? "Attachment unavailable.", ATTACHMENT_UNAVAILABLE);
  return response.data.signedUrl;
}

export type MessageSearch = { results: SearchResult[]; mode: "database" | "loaded" };

/** Server search; `null` results mean the function is missing and the caller should search loaded messages. */
export async function searchConversationMessages(conversationId: string, query: string): Promise<SearchResult[] | null> {
  const { data, error } = await supabase.rpc("search_conversation_messages", { p_conversation_id: conversationId, p_query: query, p_limit: 50 });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw messagingError(error, "Messages could not be searched.");
  }
  return (data ?? []) as SearchResult[];
}

export async function reportConversationMessage(messageId: string, reason: MessageReportReason, details: string): Promise<void> {
  const { error } = await supabase.rpc("report_conversation_message", { p_message_id: messageId, p_reason: reason, p_details: details });
  if (error) throw messagingError(error, "The report could not be submitted.");
}

export function newClientMessageId(): string {
  return Crypto.randomUUID();
}
