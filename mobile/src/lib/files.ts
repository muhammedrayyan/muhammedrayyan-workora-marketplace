// Picking files on the device and turning them into upload bodies for
// Supabase Storage. Used by message attachments, support requests, profile
// photos, company logos and portfolio images. Size/type rules stay in each
// domain's API file (copied from the matching website workflow).

import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";

/** A file chosen on the device, ready to validate and upload. */
export type PickedFile = {
  uri: string;
  /** Original file name as the member sees it (kept for downloads and support). */
  name: string;
  /** MIME type; guessed from the extension when the picker does not report one. */
  type: string;
  /** Bytes; 0 when the platform does not report a size (validate after reading). */
  size: number;
};

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

export function fileExtension(name: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(name || "").trim());
  return match?.[1] ? match[1].toLowerCase() : "";
}

export function guessMimeType(name: string, reported?: string | null): string {
  const value = String(reported || "").trim().toLowerCase();
  if (value && value !== "application/octet-stream") return value;
  return MIME_BY_EXTENSION[fileExtension(name)] ?? (value || "application/octet-stream");
}

/** "2.4 MB" style size for attachment rows. */
export function formatFileSize(bytes: unknown): string {
  const value = Number(bytes) || 0;
  if (value <= 0) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * True for names the phone made up rather than the member: Android media-store
 * ids ("1000000021.png"), picker cache UUIDs ("3F2504E0-4F89-11D3-9A0C-0305E82C3301.jpg",
 * "ImagePicker/…"), or camera defaults like "image.jpg".
 */
export function isGeneratedFileName(name: string | null | undefined): boolean {
  const base = String(name || "").trim().replace(/^.*[\\/]/, "").replace(/\.[A-Za-z0-9]+$/, "");
  if (!base) return true;
  if (/^\d{6,}$/.test(base)) return true;
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(base)) return true;
  if (/^(image|photo|picture|img|file|document)$/i.test(base)) return true;
  return false;
}

/**
 * The name shown in messages, support requests and downloads: the picker's
 * real file name when it has one, otherwise "Photo 2026-11-26 14.05.png"
 * (QA N-7: media-store names such as 1000000021.png mean nothing to people).
 */
export function friendlyFileName(name: string | null | undefined, mimeType: string, kind: "Photo" | "File" = "Photo", at: Date = new Date()): string {
  const cleaned = String(name || "").trim().replace(/^.*[\\/]/, "");
  if (cleaned && !isGeneratedFileName(cleaned)) return cleaned;
  const extension = fileExtension(cleaned) || EXTENSION_BY_MIME[String(mimeType || "").toLowerCase()] || (kind === "Photo" ? "jpg" : "bin");
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}.${pad(at.getMinutes())}`;
  return `${kind} ${stamp}.${extension === "jpeg" ? "jpg" : extension}`;
}

const EXTENSION_BY_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_BY_EXTENSION)
    .filter(([extension]) => extension !== "jpeg")
    .map(([extension, mime]) => [mime, extension]),
);

function nameFromUri(uri: string, fallback: string): string {
  const last = decodeURIComponent(String(uri).split(/[\\/]/).pop() || "").split("?")[0];
  return last || fallback;
}

/** Any document (PDF, Office, images…). Returns null when the member cancels. */
export async function pickDocument(options: { types?: string[] } = {}): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: options.types ?? "*/*",
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0]!;
  const raw = asset.name || nameFromUri(asset.uri, "file");
  const type = guessMimeType(raw, asset.mimeType);
  const name = friendlyFileName(raw, type, type.startsWith("image/") ? "Photo" : "File");
  return { uri: asset.uri, name, type, size: Number(asset.size || 0) };
}

/**
 * A photo from the library (or the camera). `square` crops to 1:1, which the
 * website uses for profile photos and company logos.
 */
export async function pickImage(options: { camera?: boolean; square?: boolean } = {}): Promise<PickedFile | null> {
  const permission = options.camera
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error("Allow GoWorkora to use your photos in your phone settings, then try again.");
  const launch = options.camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
  const result = await launch({
    mediaTypes: ["images"],
    allowsEditing: Boolean(options.square),
    aspect: options.square ? [1, 1] : undefined,
    quality: 0.85,
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0]!;
  const raw = asset.fileName || nameFromUri(asset.uri, "photo.jpg");
  const type = guessMimeType(raw, asset.mimeType);
  return { uri: asset.uri, name: friendlyFileName(raw, type), type, size: Number(asset.fileSize || 0) };
}

/**
 * Reads a picked file into an ArrayBuffer for supabase.storage.upload().
 * (React Native's fetch() can read local file:// and content:// URIs.)
 */
export async function readFileBody(file: PickedFile): Promise<ArrayBuffer> {
  const response = await fetch(file.uri);
  return response.arrayBuffer();
}
