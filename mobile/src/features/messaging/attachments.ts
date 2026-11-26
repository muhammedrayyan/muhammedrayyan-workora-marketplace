// Opening and saving private message attachments. Files are read through
// five-minute signed URLs (same as the website); nothing is cached publicly.

import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import * as WebBrowser from "expo-web-browser";

import { ATTACHMENT_UNAVAILABLE, attachmentSignedUrl } from "@/api/messaging";
import { ApiError } from "@/api/errors";

import { safeAttachmentName, type MessageAttachment } from "./workflow";

/**
 * Downloads the file into the app's cache (original name kept) and opens the
 * system share sheet so the member can save or open it in another app.
 */
export async function downloadAttachment(attachment: MessageAttachment): Promise<void> {
  try {
    const name = attachment.file_name || "Attachment";
    const url = await attachmentSignedUrl(attachment.file_path, name);
    if (!(await Sharing.isAvailableAsync())) {
      await WebBrowser.openBrowserAsync(url);
      return;
    }
    const folder = new Directory(Paths.cache, "message-attachments");
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    const target = new File(folder, safeAttachmentName(name));
    const file = await File.downloadFileAsync(url, target, { idempotent: true });
    await Sharing.shareAsync(file.uri, { mimeType: attachment.content_type || undefined, dialogTitle: name });
  } catch (cause) {
    throw new ApiError(cause, ATTACHMENT_UNAVAILABLE);
  }
}

/** PDFs open in the in-app browser (the system viewer handles them). */
export async function openAttachmentInBrowser(attachment: MessageAttachment): Promise<void> {
  try {
    const url = await attachmentSignedUrl(attachment.file_path);
    await WebBrowser.openBrowserAsync(url);
  } catch (cause) {
    throw new ApiError(cause, ATTACHMENT_UNAVAILABLE);
  }
}

/** Text attachments are shown inline in the preview sheet. */
export async function readTextAttachment(attachment: MessageAttachment): Promise<string> {
  const url = await attachmentSignedUrl(attachment.file_path);
  const response = await fetch(url);
  if (!response.ok) throw new ApiError("Attachment preview failed.", ATTACHMENT_UNAVAILABLE);
  return response.text();
}
