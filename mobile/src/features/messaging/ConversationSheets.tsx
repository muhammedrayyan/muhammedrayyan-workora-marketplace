import { Image } from "expo-image";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { errorMessage } from "@/api/errors";
import { ATTACHMENT_UNAVAILABLE, attachmentSignedUrl, reportConversationMessage, searchConversationMessages } from "@/api/messaging";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, Button, Icon, ListRow, LoadingState, StatusChip, Text, TextField, useToast } from "@/ui";
import { formatDateTime, formatRelative } from "@/utils/format";

import { downloadAttachment, openAttachmentInBrowser, readTextAttachment } from "./attachments";
import { Sheet } from "./Sheet";
import {
  MESSAGE_REPORT_DETAILS_MAX,
  MESSAGE_REPORT_REASONS,
  attachmentPreviewKind,
  conversationTimeline,
  formatMessageFileSize,
  messageAuthorLabel,
  relatedWorkPath,
  searchLoadedMessages,
  type ConversationMessage,
  type ConversationSummary,
  type MessageAttachment,
  type MessageReportReason,
  type SearchResult,
} from "./workflow";

// ---------------------------------------------------------------- Report

export function ReportSheet({ messageId, onClose }: { messageId: string | null; onClose: () => void }) {
  const { colors, radius } = useTheme();
  const toast = useToast();
  const [reason, setReason] = useState<MessageReportReason>("spam");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!messageId) return;
    setBusy(true);
    setError("");
    try {
      await reportConversationMessage(messageId, reason, details);
      toast.show("Report submitted to GoWorkora support.");
      onClose();
    } catch (cause) {
      setError(errorMessage(cause, "The report could not be submitted."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={Boolean(messageId)}
      onClose={onClose}
      kicker="Trust & safety"
      title="Report this message"
      footer={<Button title="Submit report" loading={busy} loadingTitle="Submitting…" onPress={() => void submit()} />}
    >
      <Text tone="secondary">Reports are private. GoWorkora will review the message and surrounding context.</Text>
      <Text variant="label" tone="secondary">
        Reason
      </Text>
      <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
        {MESSAGE_REPORT_REASONS.map((option) => {
          const selected = option.value === reason;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => setReason(option.value)}
              style={[
                styles.option,
                { borderRadius: radius.sm, borderColor: selected ? colors.accent : colors.line, backgroundColor: selected ? colors.accentSoft : colors.panel },
              ]}
            >
              <View style={[styles.radio, { borderColor: selected ? colors.accent : colors.lineStrong }]}>
                {selected ? <View style={[styles.radioDot, { backgroundColor: colors.accent }]} /> : null}
              </View>
              <Text>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextField
        label="Additional details (optional)"
        value={details}
        onChangeText={setDetails}
        multiline
        maxLength={MESSAGE_REPORT_DETAILS_MAX}
      />
      {error ? (
        <Text tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}

// ---------------------------------------------------------------- Preview

export function PreviewSheet({ attachment, onClose }: { attachment: MessageAttachment | null; onClose: () => void }) {
  const { colors, radius, fonts } = useTheme();
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);
  const kind = attachment ? attachmentPreviewKind(attachment.content_type, attachment.file_name) : "unsupported";
  const preview = useQuery({
    queryKey: ["messaging", "attachment-preview", attachment?.file_path ?? "", kind],
    enabled: Boolean(attachment?.file_path),
    staleTime: 240_000, // signed URLs last five minutes
    gcTime: 0,
    retry: false,
    queryFn: async (): Promise<{ url?: string; text?: string }> => {
      const file = attachment as MessageAttachment;
      if (kind === "image") return { url: await attachmentSignedUrl(file.file_path) };
      if (kind === "text") return { text: await readTextAttachment(file) };
      return {};
    },
  });
  const state = preview.isError ? { status: "error" as const } : preview.data ? { status: "ready" as const, ...preview.data } : { status: "loading" as const, url: undefined, text: undefined };

  async function download() {
    if (!attachment) return;
    setDownloading(true);
    try {
      await downloadAttachment(attachment);
    } catch (cause) {
      toast.show(errorMessage(cause, ATTACHMENT_UNAVAILABLE), "error");
    } finally {
      setDownloading(false);
    }
  }

  async function openPdf() {
    if (!attachment) return;
    try {
      await openAttachmentInBrowser(attachment);
    } catch (cause) {
      toast.show(errorMessage(cause, ATTACHMENT_UNAVAILABLE), "error");
    }
  }

  let content = <LoadingState label="Preparing a secure preview…" />;
  if (state.status === "error") {
    content = (
      <View style={styles.previewState} accessibilityRole="alert">
        <Text variant="heading">Preview unavailable</Text>
        <Text tone="secondary" align="center">
          {ATTACHMENT_UNAVAILABLE}
        </Text>
      </View>
    );
  } else if (state.status === "ready" && kind === "image" && state.url) {
    content = (
      <Image
        source={{ uri: state.url }}
        style={{ width: "100%", aspectRatio: 1, borderRadius: radius.sm, backgroundColor: colors.panel2 }}
        contentFit="contain"
        accessibilityLabel={`Preview of ${attachment?.file_name ?? "attachment"}`}
      />
    );
  } else if (state.status === "ready" && kind === "text") {
    content = (
      <View style={{ backgroundColor: colors.panel, borderRadius: radius.sm, padding: 12, borderWidth: 1, borderColor: colors.line }}>
        <Text selectable style={{ fontFamily: fonts.mono, fontSize: 13, lineHeight: 19 }}>
          {state.text}
        </Text>
      </View>
    );
  } else if (state.status === "ready" && kind === "pdf") {
    content = (
      <View style={styles.previewState}>
        <Icon name="document" size={28} color={colors.text2} />
        <Button title="Open PDF" icon="external" variant="outline" fullWidth={false} onPress={() => void openPdf()} />
      </View>
    );
  } else if (state.status === "ready") {
    content = (
      <View style={styles.previewState}>
        <Text variant="heading" align="center">
          Preview is not available for this file type
        </Text>
        <Text tone="secondary" align="center">
          Download the file to open it in a compatible application.
        </Text>
      </View>
    );
  }

  return (
    <Sheet
      visible={Boolean(attachment)}
      onClose={onClose}
      kicker="Secure attachment preview"
      title={attachment?.file_name ?? ""}
      footer={
        <>
          <Text variant="small" tone="muted">
            The file remains private to authorized conversation members.
          </Text>
          <Button title="Download file" icon="download" loading={downloading} onPress={() => void download()} />
        </>
      }
    >
      <Text variant="small" tone="muted">
        {formatMessageFileSize(attachment?.size_bytes)}
      </Text>
      {content}
    </Sheet>
  );
}

// ---------------------------------------------------------------- Attach

export function AttachSheet({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (source: "library" | "camera" | "document") => void;
}) {
  const { colors, radius } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} title="Attach files">
      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <ListRow icon="image" title="Photo library" onPress={() => onPick("library")} />
        <ListRow icon="camera" title="Take a photo" onPress={() => onPick("camera")} />
        <ListRow icon="document" title="Document" subtitle="PDF, Office or text file" onPress={() => onPick("document")} />
      </View>
      <Text variant="small" tone="muted">
        PDF, Office, text, JPG, PNG or WebP · 10 MB per file
      </Text>
    </Sheet>
  );
}

// ---------------------------------------------------------------- Details + search

export function DetailsSheet({
  visible,
  onClose,
  active,
  messages,
  userId,
  favorite,
  onToggleFavorite,
  onJumpTo,
}: {
  visible: boolean;
  onClose: () => void;
  active: ConversationSummary;
  messages: ConversationMessage[];
  userId: string;
  favorite: boolean;
  onToggleFavorite: () => void;
  onJumpTo: (messageId: string) => void;
}) {
  const { colors, radius, type } = useTheme();
  const [view, setView] = useState<"overview" | "search">("overview");
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [mode, setMode] = useState<"database" | "loaded">("database");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    setView("overview");
    onClose();
  };

  async function search() {
    const normalized = query.trim();
    setSearched(normalized);
    setError("");
    if (normalized.length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const found = await searchConversationMessages(active.conversation_id, normalized);
      setResults(found ?? searchLoadedMessages(messages, normalized));
      setMode(found ? "database" : "loaded");
    } catch (cause) {
      setResults([]);
      setError(errorMessage(cause, "Messages could not be searched."));
    } finally {
      setSearching(false);
    }
  }

  const relatedPath = active.related_url ? relatedWorkPath(active.related_url) : null;
  const latest = messages.at(-1)?.created_at ?? null;
  const available = active.other_account_status === "active";

  if (view === "search") {
    return (
      <Sheet visible={visible} onClose={close} kicker="Conversation tools" title="Search messages">
        <View style={[styles.search, { backgroundColor: colors.panel, borderColor: colors.lineStrong, borderRadius: radius.pill }]}>
          <Icon name="search" size={18} color={colors.text3} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void search()}
            placeholder="Search this conversation"
            placeholderTextColor={colors.text3}
            selectionColor={colors.accent}
            accessibilityLabel="Search messages"
            returnKeyType="search"
            autoFocus
            style={[type.body, { flex: 1, color: colors.text, paddingVertical: 8 }]}
          />
        </View>
        <Button title="Search" size="sm" loading={searching} onPress={() => void search()} />
        {error ? (
          <Text tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        ) : !searched ? (
          <Text tone="secondary">Find a word or phrase in this private conversation.</Text>
        ) : !searching && !results.length ? (
          <Text tone="secondary">No messages matched “{searched}”.</Text>
        ) : (
          results.map((item) => {
            const loaded = messages.some((message) => message.message_id === item.message_id);
            return (
              <Pressable
                key={item.message_id}
                disabled={!loaded}
                onPress={() => {
                  close();
                  onJumpTo(item.message_id);
                }}
                style={[styles.result, { borderColor: colors.line, borderRadius: radius.sm, backgroundColor: colors.panel }]}
              >
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Text variant="label">{messageAuthorLabel(item, userId)}</Text>
                  <Text variant="small" tone="muted">
                    {formatDateTime(item.created_at)}
                  </Text>
                </View>
                <Text variant="small" tone="secondary" numberOfLines={3}>
                  {item.body}
                </Text>
              </Pressable>
            );
          })
        )}
        {mode === "loaded" && results.length ? (
          <Text variant="small" tone="muted">
            Search covers the messages currently loaded on this device.
          </Text>
        ) : null}
        <Button title="← Conversation details" variant="ghost" size="sm" onPress={() => setView("overview")} />
      </Sheet>
    );
  }

  return (
    <Sheet visible={visible} onClose={close} kicker="Conversation details" title="Work context">
      <View style={{ alignItems: "center", gap: 6 }}>
        <Avatar name={active.other_display_name} size={56} />
        <Text variant="heading" align="center">
          {active.other_display_name || "GoWorkora member"}
        </Text>
        <Text tone="secondary" align="center">
          {active.subject || "GoWorkora conversation"}
        </Text>
        <StatusChip label={available ? "Available to message" : "Participant unavailable"} tone={available ? "success" : "neutral"} />
      </View>
      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        {relatedPath ? <ListRow icon="external" title="View related work" onPress={() => void openWebsite(relatedPath)} /> : null}
        <ListRow icon="search" title="Search messages" onPress={() => setView("search")} />
        <ListRow icon={favorite ? "starFilled" : "star"} title={favorite ? "Remove favorite" : "Add to favorites"} onPress={onToggleFavorite} showChevron={false} />
      </View>
      <Text variant="kicker" tone="muted">
        Activity timeline
      </Text>
      <View style={{ gap: 10 }}>
        {conversationTimeline(active, latest, formatRelative).map(([title, copy], index, steps) => (
          <View key={title} style={{ flexDirection: "row", gap: 10 }}>
            <Icon name={index === steps.length - 1 ? "info" : "success"} size={16} color={index === steps.length - 1 ? colors.accent : colors.text3} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label">{title}</Text>
              <Text variant="small" tone="secondary">
                {copy}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 12, gap: 4 }}>
        <Text variant="bodyStrong">Keep work protected</Text>
        <Text variant="small" tone="secondary">
          Keep project decisions and files in this conversation. Report messages that appear unsafe.
        </Text>
        <Pressable accessibilityRole="link" onPress={() => void openWebsite("/trust-and-safety")}>
          <Text variant="label" tone="accent">
            Trust & Safety
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, paddingHorizontal: 12, minHeight: 46 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  previewState: { alignItems: "center", gap: 10, paddingVertical: 24 },
  search: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, paddingHorizontal: 14, minHeight: 44 },
  result: { borderWidth: 1, padding: 10, gap: 4 },
});
