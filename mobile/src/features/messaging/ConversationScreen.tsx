import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { errorMessage } from "@/api/errors";
import { ATTACHMENT_UNAVAILABLE, listConversationMessages, newClientMessageId, resolveConversationId, sendConversationMessage } from "@/api/messaging";
import { useAuth } from "@/features/auth/AuthProvider";
import { pickDocument, pickImage, readFileBody, type PickedFile } from "@/lib/files";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, EmptyState, ErrorState, Icon, LoadingState, Screen, StatusChip, Text, useToast } from "@/ui";

import { downloadAttachment } from "./attachments";
import { AttachSheet, DetailsSheet, PreviewSheet, ReportSheet } from "./ConversationSheets";
import { useConversationFavorites, useConversationMessages, useConversations, useMessagingRealtime, useToggleFavorite } from "./hooks";
import { DayDivider, MessageItem } from "./MessageItem";
import {
  MESSAGE_ATTACHMENT_HINT,
  MESSAGE_ATTACHMENT_PICKER_TYPES,
  MESSAGE_MAX_LENGTH,
  PARTICIPANT_UNAVAILABLE,
  formatMessageFileSize,
  groupMessageDate,
  mergeMessages,
  messageKey,
  relatedWorkPath,
  validateMessageDraft,
  type ConversationMessage,
  type MessageAttachment,
} from "./workflow";

const UUID = /^[0-9a-f-]{36}$/i;

/** One conversation (web: #messages/<id> in features/messaging/experience.js). */
export function ConversationScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const requestedId = String(params.id || "").toLowerCase();
  const { user, profile } = useAuth();
  const userId = user?.id ?? "";
  const router = useRouter();
  const toast = useToast();
  const { colors, radius, type } = useTheme();
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<ConversationMessage>>(null);

  const conversations = useConversations(userId);
  const favorites = useConversationFavorites(userId);
  const toggleFavorite = useToggleFavorite(userId);
  const active = conversations.data?.find((item) => item.conversation_id === requestedId) ?? null;

  // Old links can point at a merged duplicate: open the thread that now holds its messages.
  const canonical = useQuery({
    queryKey: ["messaging", userId, "resolve", requestedId],
    queryFn: () => resolveConversationId(requestedId),
    enabled: Boolean(userId && UUID.test(requestedId) && conversations.isSuccess && !active),
    staleTime: Infinity,
  });
  useEffect(() => {
    if (canonical.data && canonical.data !== requestedId) router.replace(`/messages/${canonical.data}`);
  }, [canonical.data, requestedId, router]);

  const page = useConversationMessages(userId, active ? requestedId : null);
  useMessagingRealtime(userId, requestedId);

  const [older, setOlder] = useState<ConversationMessage[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState<ConversationMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [failedDraft, setFailedDraft] = useState<{ body: string; files: PickedFile[] } | null>(null);
  const [reportTarget, setReportTarget] = useState<string | null>(null);
  const [preview, setPreview] = useState<MessageAttachment | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [keyboardShown, setKeyboardShown] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setKeyboardShown(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboardShown(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const serverMessages = page.data?.messages;
  const messages = useMemo(() => {
    const server = mergeMessages(older, serverMessages ?? []);
    const delivered = new Set(server.map((message) => message.client_generated_id).filter(Boolean));
    return mergeMessages(server, pending.filter((message) => !delivered.has(message.client_generated_id)));
  }, [older, serverMessages, pending]);
  // Inverted list: newest first.
  const reversed = useMemo(() => [...messages].reverse(), [messages]);
  const hasOlder = olderHasMore ?? page.data?.hasOlder ?? false;

  const favorite = Boolean(active && favorites.data?.has(active.conversation_id));
  const participantAvailable = active?.other_account_status === "active";
  const canSend = Boolean(active) && participantAvailable && (profile?.account_status ?? "active") === "active";

  const onPreview = (attachment: MessageAttachment) => setPreview(attachment);
  const onReport = (message: ConversationMessage) => setReportTarget(message.message_id);
  const onDownload = (attachment: MessageAttachment) => {
    void downloadAttachment(attachment).catch((cause) => toast.show(errorMessage(cause, ATTACHMENT_UNAVAILABLE), "error"));
  };

  async function loadOlder() {
    const oldest = messages.find((message) => !message.optimistic && !message.failed);
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const next = await listConversationMessages(requestedId, oldest.created_at);
      setOlder((current) => mergeMessages(next.messages, current));
      setOlderHasMore(next.hasOlder);
    } catch (cause) {
      toast.show(errorMessage(cause), "error");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function addFile(source: "library" | "camera" | "document") {
    setAttachOpen(false);
    try {
      const picked =
        source === "document" ? await pickDocument({ types: MESSAGE_ATTACHMENT_PICKER_TYPES }) : await pickImage({ camera: source === "camera" });
      if (!picked) return;
      const file = picked.size > 0 ? picked : { ...picked, size: (await readFileBody(picked)).byteLength };
      const next = [...files, file];
      const validation = validateMessageDraft(draft || "attachment", next);
      if (validation.files) {
        setError(validation.files);
        return;
      }
      setFiles(next);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error && cause.message.startsWith("Allow GoWorkora") ? cause.message : errorMessage(cause));
    }
  }

  async function send() {
    if (!active || sending) return;
    const body = draft;
    const outgoing = [...files];
    const validation = validateMessageDraft(body, outgoing);
    if (validation.message || validation.files) {
      setError(validation.message || validation.files || "");
      return;
    }
    const clientId = newClientMessageId();
    const optimistic: ConversationMessage = {
      message_id: clientId,
      sender_user_id: userId,
      sender_display_name: profile?.full_name ?? null,
      body: body.trim(),
      client_generated_id: clientId,
      created_at: new Date().toISOString(),
      attachments: outgoing.map((file) => ({ file_name: file.name, file_path: "", content_type: file.type, size_bytes: file.size })),
      optimistic: true,
    };
    setPending((current) => [...current, optimistic]);
    setSending(true);
    setDraft("");
    setFiles([]);
    setError("");
    setFailedDraft(null);
    list.current?.scrollToOffset({ offset: 0, animated: true });
    try {
      await sendConversationMessage({
        conversationId: active.conversation_id,
        userId,
        body,
        files: outgoing,
        clientGeneratedId: clientId,
        onProgress: setProgress,
      });
      await Promise.all([page.refetch(), conversations.refetch()]);
      setPending((current) => current.filter((message) => message.message_id !== clientId));
    } catch (cause) {
      setPending((current) => current.map((message) => (message.message_id === clientId ? { ...message, optimistic: false, failed: true } : message)));
      setFailedDraft({ body, files: outgoing });
      setError(errorMessage(cause, "The message was not sent. Restore the draft and try again."));
    } finally {
      setSending(false);
      setProgress(0);
    }
  }

  function restoreDraft() {
    if (!failedDraft) return;
    setDraft(failedDraft.body);
    setFiles(failedDraft.files);
    setPending((current) => current.filter((message) => !message.failed));
    setFailedDraft(null);
    setError("");
  }

  function jumpTo(messageId: string) {
    const index = reversed.findIndex((message) => message.message_id === messageId);
    if (index < 0) return;
    list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    setHighlight(messageId);
    setTimeout(() => setHighlight((current) => (current === messageId ? null : current)), 1800);
  }

  const title = active?.other_display_name || "Conversation";
  const header = (
    <Stack.Screen
      options={{
        title,
        headerRight: active
          ? () => (
              <Pressable accessibilityRole="button" accessibilityLabel="Show conversation details" onPress={() => setDetailsOpen(true)} hitSlop={10}>
                <Icon name="info" size={22} color={colors.text2} />
              </Pressable>
            )
          : undefined,
      }}
    />
  );

  if (conversations.isPending || (canonical.isFetching && !active)) {
    return (
      <Screen edges={["left", "right"]} scroll={false} contentStyle={{ justifyContent: "center" }}>
        {header}
        <LoadingState label="Loading conversation…" />
      </Screen>
    );
  }
  if (conversations.isError) {
    return (
      <Screen edges={["left", "right"]} scroll={false} contentStyle={{ justifyContent: "center" }}>
        {header}
        <ErrorState message={errorMessage(conversations.error)} onRetry={() => void conversations.refetch()} />
      </Screen>
    );
  }
  if (!active) {
    return (
      <Screen edges={["left", "right"]} scroll={false} contentStyle={{ justifyContent: "center" }}>
        {header}
        <EmptyState
          icon="warning"
          title="Conversation unavailable"
          body="It may have been closed or you no longer have access."
          actionTitle="Back to messages"
          onAction={() => (router.canGoBack() ? router.back() : router.replace(profile?.role === "client" ? "/client/messages" : "/freelancer/messages"))}
        />
      </Screen>
    );
  }

  const relatedPath = relatedWorkPath(active.related_url);

  return (
    <Screen edges={["left", "right"]} scroll={false} padded={false}>
      {header}
      <View style={[styles.context, { borderBottomColor: colors.line, backgroundColor: colors.bgElev }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="label" numberOfLines={1}>
            {active.subject || "GoWorkora conversation"}
          </Text>
          {active.conversation_type ? <StatusChip label={active.conversation_type} dot={false} /> : null}
        </View>
        {relatedPath ? (
          <Pressable accessibilityRole="link" onPress={() => void openWebsite(relatedPath)} hitSlop={8} style={styles.related}>
            <Text variant="label" tone="accent">
              Related work
            </Text>
            <Icon name="external" size={14} color={colors.accent} />
          </Pressable>
        ) : null}
      </View>
      {!participantAvailable ? (
        <View style={[styles.banner, { backgroundColor: colors.warningSoft }]}>
          <Text variant="small">{PARTICIPANT_UNAVAILABLE}</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        {page.isPending ? (
          <View style={[styles.fill, { justifyContent: "center" }]}>
            <LoadingState label="Loading messages…" />
          </View>
        ) : page.isError ? (
          <View style={[styles.fill, { justifyContent: "center" }]}>
            <ErrorState message={errorMessage(page.error)} onRetry={() => void page.refetch()} />
          </View>
        ) : !messages.length ? (
          <View style={[styles.fill, { justifyContent: "center" }]}>
            <EmptyState icon="chat" title="Start with a clear hello" body="Keep project details, files, and decisions together here." />
          </View>
        ) : (
          <FlatList
            ref={list}
            inverted
            data={reversed}
            keyExtractor={messageKey}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={styles.thread}
            accessibilityLabel="Conversation messages"
            onScrollToIndexFailed={(info) => list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true })}
            ListFooterComponent={
              hasOlder ? (
                <Button title="Load older messages" variant="ghost" size="sm" loading={loadingOlder} onPress={() => void loadOlder()} />
              ) : undefined
            }
            renderItem={({ item, index }) => {
              const previous = reversed[index + 1];
              const day = groupMessageDate(item.created_at);
              const showDay = !previous || groupMessageDate(previous.created_at) !== day;
              return (
                <View>
                  {showDay ? <DayDivider label={day} /> : null}
                  <MessageItem
                    message={item}
                    own={item.sender_user_id === userId}
                    highlighted={highlight === item.message_id}
                    onPreview={onPreview}
                    onDownload={onDownload}
                    onReport={onReport}
                  />
                </View>
              );
            }}
          />
        )}

        <View
          style={[
            styles.composer,
            { borderTopColor: colors.line, backgroundColor: colors.bgElev, paddingBottom: (keyboardShown ? 0 : insets.bottom) + 10 },
          ]}
        >
          {error ? (
            <View style={styles.errorRow} accessibilityRole="alert">
              <Text variant="small" tone="danger" style={{ flex: 1 }}>
                {error}
              </Text>
              {failedDraft ? <Button title="Restore draft" size="sm" variant="outline" fullWidth={false} onPress={restoreDraft} /> : null}
            </View>
          ) : null}
          {files.length ? (
            <View style={styles.chips}>
              {files.map((file, index) => (
                <View key={`${file.uri}-${index}`} style={[styles.chip, { backgroundColor: colors.panel2, borderRadius: radius.pill }]}>
                  <Text variant="small" numberOfLines={1} style={{ maxWidth: 160 }}>
                    {file.name}
                  </Text>
                  <Text variant="small" tone="muted">
                    {formatMessageFileSize(file.size)}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${file.name}`}
                    hitSlop={8}
                    onPress={() => setFiles((current) => current.filter((_, position) => position !== index))}
                  >
                    <Icon name="close" size={14} color={colors.text2} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          {sending && progress > 0 && progress < 100 ? (
            <Text variant="small" tone="muted" accessibilityRole="progressbar">
              Uploading attachments… {progress}%
            </Text>
          ) : null}
          <View style={styles.inputRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Attach files"
              disabled={sending || !participantAvailable}
              onPress={() => setAttachOpen(true)}
              hitSlop={6}
              style={[styles.roundButton, { borderColor: colors.lineStrong, opacity: sending || !participantAvailable ? 0.4 : 1 }]}
            >
              <Icon name="attach" size={20} color={colors.text2} />
            </Pressable>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              editable={canSend && !sending}
              multiline
              maxLength={MESSAGE_MAX_LENGTH}
              placeholder="Send a message…"
              placeholderTextColor={colors.text3}
              selectionColor={colors.accent}
              accessibilityLabel="Message"
              style={[
                type.body,
                styles.input,
                { color: colors.text, backgroundColor: colors.panel, borderColor: colors.lineStrong, borderRadius: radius.md },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={sending ? "Sending…" : "Send"}
              disabled={!canSend || sending}
              onPress={() => void send()}
              hitSlop={6}
              style={[styles.roundButton, { backgroundColor: colors.accent, borderColor: colors.accent, opacity: !canSend || sending ? 0.5 : 1 }]}
            >
              <Icon name="send" size={18} color={colors.accentInk} />
            </Pressable>
          </View>
          <Text variant="small" tone="muted">
            Private to conversation members · {MESSAGE_ATTACHMENT_HINT}
          </Text>
        </View>
      </KeyboardAvoidingView>

      <AttachSheet visible={attachOpen} onClose={() => setAttachOpen(false)} onPick={(source) => void addFile(source)} />
      <ReportSheet key={reportTarget ?? "none"} messageId={reportTarget} onClose={() => setReportTarget(null)} />
      <PreviewSheet attachment={preview} onClose={() => setPreview(null)} />
      <DetailsSheet
        visible={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        active={active}
        messages={messages}
        userId={userId}
        favorite={favorite}
        onToggleFavorite={() =>
          toggleFavorite.mutate(
            { conversationId: active.conversation_id, favorite: !favorite },
            { onError: (cause) => toast.show(errorMessage(cause, "That conversation could not be updated."), "error") },
          )
        }
        onJumpTo={jumpTo}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  context: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  related: { flexDirection: "row", alignItems: "center", gap: 4 },
  banner: { paddingHorizontal: 16, paddingVertical: 10 },
  thread: { paddingHorizontal: 14, paddingVertical: 12, gap: 2 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 10, gap: 8 },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, borderWidth: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10, minHeight: 44, maxHeight: 140 },
  roundButton: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
