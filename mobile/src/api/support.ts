// Help & support — the same RPCs, table, bucket and paths as the website's
// support page (public/goworkora/pages/account-pages.js supportPage and
// pages/support-requests.js). Each request is a conversation: the member's
// request, GoWorkora's replies and the member's answers.

import * as Crypto from "expo-crypto";

import { fileExtension, readFileBody, type PickedFile } from "@/lib/files";
import { supabase } from "@/lib/supabase";

import { settingsApiError } from "./settings";

export const SUPPORT_BUCKET = "support-attachments";
export const SUPPORT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Pure helpers ported from pages/support-requests.js (parity-tested)

export const SUPPORT_STATUS_LABELS: Readonly<Record<string, string>> = Object.freeze({
  submitted: "Received",
  in_progress: "In progress",
  waiting_for_user: "Waiting for your reply",
  resolved: "Resolved",
  closed: "Closed",
});

/** Plain-language status; unknown values are made readable instead of shown raw. */
export function supportStatusLabel(status: unknown): string {
  const value = String(status || "");
  return SUPPORT_STATUS_LABELS[value] || (value ? value.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase()) : "Received");
}

export function supportStatusHint(status: unknown): string {
  if (status === "waiting_for_user") return "GoWorkora support needs more information from you. Reply below.";
  if (status === "resolved") return "Marked as resolved. Reply below if you still need help and it will be reopened.";
  if (status === "closed") return "This request is closed. Start a new request if you still need help.";
  return "GoWorkora support will reply here and by notification.";
}

/** The name a member chose for their file; never the random storage name. */
export function attachmentDisplayName(request: { attachment_name?: string | null; attachment_path?: string | null } | null | undefined): string {
  const saved = String(request?.attachment_name || "").trim();
  if (saved) return saved;
  const stored = String(request?.attachment_path || "").split("/").pop() ?? "";
  // Uploads are stored as <uuid>.<ext>; that random name is never shown.
  if (stored && !/^[0-9a-f]{8}-?[0-9a-f-]*\.[a-z0-9]{1,8}$/i.test(stored)) return stored;
  const extension = stored.match(/\.([A-Za-z0-9]{1,8})$/)?.[1];
  return extension ? `attachment.${extension.toLowerCase()}` : "attachment";
}

/** Keeps a chosen file name safe to store: no folders or control characters. */
export function safeSupportFileName(name: unknown): string | null {
  const cleaned = String(name || "")
    .normalize("NFC")
     
    .replace(/[/\\\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  if (cleaned.length <= 180) return cleaned;
  const extension = cleaned.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] || "";
  return cleaned.slice(0, 180 - extension.length).trim() + extension;
}

export function canReplyToSupportRequest(request: { status?: string | null } | null | undefined): boolean {
  return Boolean(request) && request!.status !== "closed";
}

// ---------------------------------------------------------------------------
// Form rules (web: <select>/<input> attributes and SUPPORT_ATTACHMENT_TYPES)

export const SUPPORT_CATEGORIES: { value: string; label: string }[] = [
  { value: "account", label: "Account" },
  { value: "job", label: "Task" },
  { value: "proposal", label: "Proposal" },
  { value: "contract", label: "Contract" },
  { value: "payment", label: "Payment" },
  { value: "safety", label: "Safety" },
  { value: "technical", label: "Technical" },
  { value: "other", label: "Other" },
];

const SUPPORT_ATTACHMENT_TYPES = new Map([
  ["pdf", "application/pdf"],
  ["txt", "text/plain"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

export const SUPPORT_ATTACHMENT_HINT = "Optional: PDF, TXT, JPG, PNG or WebP; up to 10 MB";
export const SUPPORT_DOCUMENT_TYPES = [...new Set(SUPPORT_ATTACHMENT_TYPES.values())];

/** Web: size check, then extension + MIME check. Returns an error message or "". */
export function validateSupportAttachment(file: Pick<PickedFile, "name" | "type" | "size">): string {
  if (file.size > SUPPORT_ATTACHMENT_MAX_BYTES) return "The attachment must be no larger than 10 MB.";
  const extension = fileExtension(file.name);
  if (!SUPPORT_ATTACHMENT_TYPES.has(extension) || SUPPORT_ATTACHMENT_TYPES.get(extension) !== file.type) {
    return "Choose a valid PDF, TXT, JPG, PNG or WebP attachment.";
  }
  return "";
}

export type SupportRequestInput = {
  category: string;
  subject: string;
  description: string;
  relatedReference: string;
  attachment: PickedFile | null;
};

/** Mirrors the web form limits (subject 5–180, details 20–10,000, reference ≤ 180). */
export function validateSupportRequest(input: SupportRequestInput): string {
  const subject = input.subject.trim();
  const description = input.description.trim();
  if (subject.length < 5 || subject.length > 180) return "Write a subject of 5 to 180 characters.";
  if (description.length < 20 || description.length > 10000) return "Describe the problem in 20 to 10,000 characters.";
  if (input.relatedReference.trim().length > 180) return "Keep the related reference under 180 characters.";
  if (input.attachment) return validateSupportAttachment(input.attachment);
  return "";
}

export function validateSupportReply(message: string): string {
  const length = message.trim().length;
  if (length < 2 || length > 4000) return "Write a reply of 2 to 4,000 characters.";
  return "";
}

// ---------------------------------------------------------------------------
// Data

export type SupportMessage = { kind: "member" | "team"; body: string; created_at: string; author?: string | null };

export type SupportRequest = {
  id: string;
  reference_code: string;
  category: string;
  subject: string;
  status: string;
  created_at: string;
  updated_at: string | null;
  attachment_path: string | null;
  attachment_name: string | null;
  messages: SupportMessage[];
  /** Signed link that downloads under the member's original file name (10 minutes). */
  attachment_url?: string | null;
};

/** my_support_requests(p_limit) + a signed download link for each attachment. */
export async function listSupportRequests(): Promise<SupportRequest[]> {
  const { data, error } = await supabase.rpc("my_support_requests", { p_limit: 20 });
  if (error) throw settingsApiError(error, "Existing support requests could not be loaded.");
  const rows = (Array.isArray(data) ? data : []) as SupportRequest[];
  await Promise.all(
    rows.map(async (row) => {
      row.messages = Array.isArray(row.messages) ? row.messages : [];
      if (!row.attachment_path) return;
      const { data: signed } = await supabase.storage
        .from(SUPPORT_BUCKET)
        .createSignedUrl(row.attachment_path, 600, { download: attachmentDisplayName(row) });
      row.attachment_url = signed?.signedUrl ?? null;
    }),
  );
  return rows;
}

/** Uploads the attachment (if any) to <user id>/<uuid>.<ext>, then inserts the request. */
export async function createSupportRequest(userId: string, input: SupportRequestInput): Promise<{ reference_code: string; id: string }> {
  const problem = validateSupportRequest(input);
  if (problem) throw settingsApiError(new Error(problem), problem);
  let attachmentPath: string | null = null;
  const file = input.attachment;
  if (file) {
    const body = await readFileBody(file);
    if (body.byteLength > SUPPORT_ATTACHMENT_MAX_BYTES) {
      const message = "The attachment must be no larger than 10 MB.";
      throw settingsApiError(new Error(message), message);
    }
    attachmentPath = `${userId}/${Crypto.randomUUID()}.${fileExtension(file.name)}`;
    const { error: uploadError } = await supabase.storage.from(SUPPORT_BUCKET).upload(attachmentPath, body, { upsert: false, contentType: file.type });
    if (uploadError) throw settingsApiError(uploadError, "The attachment could not be uploaded.");
  }
  const relatedReference = input.relatedReference.trim();
  const { data, error } = await supabase
    .from("support_requests")
    .insert({
      user_id: userId,
      category: input.category || "other",
      subject: input.subject.trim(),
      description: input.description.trim(),
      related_reference: relatedReference || null,
      attachment_path: attachmentPath,
      attachment_name: attachmentPath && file ? safeSupportFileName(file.name) : null,
    })
    .select("id, reference_code")
    .single();
  if (error || !data) {
    if (attachmentPath) await supabase.storage.from(SUPPORT_BUCKET).remove([attachmentPath]);
    throw settingsApiError(error, "The support request could not be submitted.");
  }
  return data as { reference_code: string; id: string };
}

export async function replyToSupportRequest(requestId: string, message: string): Promise<void> {
  const problem = validateSupportReply(message);
  if (problem) throw settingsApiError(new Error(problem), problem);
  const { error } = await supabase.rpc("reply_to_support_request", { p_request_id: requestId, p_message: message.trim() });
  if (error) throw settingsApiError(error, "Your reply could not be sent.");
}
