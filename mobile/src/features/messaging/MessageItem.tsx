import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, Text } from "@/ui";

import {
  SYSTEM_AUTHOR_LABEL,
  attachmentBadge,
  attachmentPreviewKind,
  formatMessageFileSize,
  isSystemMessage,
  type ConversationMessage,
  type MessageAttachment,
} from "./workflow";

export function messageTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "am" : "pm"}`;
}

export function DayDivider({ label }: { label: string }) {
  const { colors, radius } = useTheme();
  return (
    <View style={styles.dayRow} accessibilityRole="header">
      <View style={[styles.dayLine, { backgroundColor: colors.line }]} />
      <View style={{ backgroundColor: colors.panel2, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 }}>
        <Text variant="small" tone="muted">
          {label}
        </Text>
      </View>
      <View style={[styles.dayLine, { backgroundColor: colors.line }]} />
    </View>
  );
}

type Props = {
  message: ConversationMessage;
  own: boolean;
  highlighted?: boolean;
  onPreview: (attachment: MessageAttachment) => void;
  onDownload: (attachment: MessageAttachment) => void;
  onReport: (message: ConversationMessage) => void;
};

/** One message: a neutral "GoWorkora update" note for system messages, otherwise a bubble. */
export const MessageItem = memo(function MessageItem({ message, own, highlighted, onPreview, onDownload, onReport }: Props) {
  const { colors, radius } = useTheme();

  if (isSystemMessage(message)) {
    return (
      <View
        accessibilityRole="text"
        accessibilityLabel={`${SYSTEM_AUTHOR_LABEL}. ${message.body ?? ""}`}
        style={[styles.system, { backgroundColor: colors.panel2, borderColor: colors.line, borderRadius: radius.md }]}
      >
        <Text variant="kicker" tone="muted">
          {SYSTEM_AUTHOR_LABEL}
        </Text>
        <Text variant="small" tone="secondary" align="center">
          {message.body}
        </Text>
        <Text variant="small" tone="muted">
          {messageTime(message.created_at)}
        </Text>
      </View>
    );
  }

  const files = Array.isArray(message.attachments) ? message.attachments : [];
  const name = own ? "You" : message.sender_display_name || "GoWorkora member";
  return (
    <View style={[styles.wrap, own ? styles.wrapOwn : null]}>
      {own ? null : <Avatar name={message.sender_display_name} size={28} />}
      <View
        style={[
          styles.bubble,
          {
            borderRadius: radius.md,
            backgroundColor: own ? colors.accentSoft : colors.panel,
            borderColor: highlighted ? colors.accent : message.failed ? colors.danger : own ? colors.accentSoft : colors.line,
            opacity: message.optimistic ? 0.7 : 1,
          },
          // File cards need the full bubble width so names and actions stay readable.
          files.length ? styles.bubbleWithFiles : null,
        ]}
      >
        <View style={styles.meta}>
          <Text variant="label" numberOfLines={1} style={{ flexShrink: 1 }}>
            {name}
          </Text>
          <Text variant="small" tone="muted">
            {messageTime(message.created_at)}
          </Text>
          {message.optimistic ? (
            <Text variant="small" tone="muted">
              Sending…
            </Text>
          ) : null}
          {message.failed ? (
            <Text variant="small" tone="danger">
              Not sent
            </Text>
          ) : null}
        </View>
        {message.body ? <Text selectable>{message.body}</Text> : null}
        {files.map((file, index) => (
          <AttachmentRow
            key={`${file.file_path || file.file_name}-${index}`}
            file={file}
            disabled={!file.file_path || Boolean(message.optimistic)}
            onPreview={() => onPreview(file)}
            onDownload={() => onDownload(file)}
          />
        ))}
        {!own && !message.optimistic ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Report this message" onPress={() => onReport(message)} hitSlop={8} style={styles.report}>
            <Text variant="small" tone="muted">
              Report
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

function AttachmentRow({
  file,
  disabled,
  onPreview,
  onDownload,
}: {
  file: MessageAttachment;
  disabled: boolean;
  onPreview: () => void;
  onDownload: () => void;
}) {
  const { colors, radius, fonts } = useTheme();
  const kind = attachmentPreviewKind(file.content_type, file.file_name);
  return (
    <View style={[styles.attachment, { borderColor: colors.line, backgroundColor: colors.bgElev, borderRadius: radius.sm }]}>
      <View style={[styles.fileIcon, { backgroundColor: colors.panel2, borderRadius: radius.sm }]}>
        <Text style={{ fontFamily: fonts.monoMedium, fontSize: 10, color: colors.text2 }}>{attachmentBadge(kind)}</Text>
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" numberOfLines={1}>
          {file.file_name}
        </Text>
        <Text variant="small" tone="muted">
          {formatMessageFileSize(file.size_bytes)}
        </Text>
        <View style={styles.fileActions}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Preview ${file.file_name}`} disabled={disabled} onPress={onPreview} hitSlop={6} style={{ opacity: disabled ? 0.4 : 1 }}>
        <Text variant="label" tone="accent">
          Preview
        </Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Download ${file.file_name}`} disabled={disabled} onPress={onDownload} hitSlop={6} style={{ opacity: disabled ? 0.4 : 1 }}>
        <Text variant="label" tone="accent">
          Download
        </Text>
      </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dayRow: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 10 },
  dayLine: { flex: 1, height: StyleSheet.hairlineWidth },
  system: { alignSelf: "center", alignItems: "center", gap: 4, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, maxWidth: "92%", marginVertical: 4 },
  wrap: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginVertical: 4, maxWidth: "100%" },
  wrapOwn: { justifyContent: "flex-end" },
  bubble: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 6, maxWidth: "84%", flexShrink: 1 },
  meta: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  bubbleWithFiles: { width: "84%" },
  attachment: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, padding: 8 },
  fileActions: { flexDirection: "row", gap: 16, marginTop: 4 },
  fileIcon: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  report: { alignSelf: "flex-start" },
});
