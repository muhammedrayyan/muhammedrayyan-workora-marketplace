import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import { attachmentDisplayName, canReplyToSupportRequest, replyToSupportRequest, supportStatusHint, validateSupportReply } from "@/api/support";
import { useAuth } from "@/features/auth/AuthProvider";
import { StatusNote } from "@/features/settings/components";
import { SupportStatusChip } from "@/features/support/SupportStatusChip";
import { useSupportRequests } from "@/features/support/useSupportRequests";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, EmptyState, ErrorState, Icon, LoadingState, Screen, Text, TextField, useToast } from "@/ui";
import { formatDateTime } from "@/utils/format";
import { usePullRefresh } from "@/lib/usePullRefresh";

/** One support request as a conversation (web: <details class="pages-support-request">). */
export default function SupportRequestThread() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { colors, radius } = useTheme();
  const requests = useSupportRequests();
  const request = (requests.data ?? []).find((row) => row.id === id);
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState<{ message: string; tone: "info" | "success" | "error" } | null>(null);

  const send = useMutation({
    mutationFn: async () => {
      const problem = validateSupportReply(reply);
      if (problem) throw Object.assign(new Error(problem), { member: true });
      await replyToSupportRequest(String(id), reply);
    },
    onSuccess: async () => {
      setReply("");
      setStatus({ message: "Reply sent. GoWorkora support has been notified.", tone: "success" });
      toast.show("Reply sent");
      await queryClient.invalidateQueries({ queryKey: queryKeys.support(user?.id ?? "") });
    },
    onError: (cause) =>
      setStatus({
        message: (cause as { member?: boolean }).member ? (cause as Error).message : errorMessage(cause, "Your reply could not be sent."),
        tone: "error",
      }),
  });

  const title = request?.reference_code ?? "Support request";
  const pull = usePullRefresh(requests.refetch);
  if (!request) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title }} />
        {requests.isPending ? (
          <LoadingState label="Loading support requests…" />
        ) : requests.isError ? (
          <ErrorState message={errorMessage(requests.error, "Existing support requests could not be loaded.")} onRetry={() => void requests.refetch()} />
        ) : (
          <EmptyState title="Request not found" body="This support request is not on your account." actionTitle="All requests" onAction={() => router.replace("/support")} />
        )}
      </Screen>
    );
  }

  const canReply = canReplyToSupportRequest(request);
  // The request's attachment was sent with the member's first message: show it there.
  const attachmentIndex = request.attachment_path ? request.messages.findIndex((message) => message.kind !== "team") : -1;
  return (
    <Screen edges={["left", "right", "bottom"]} keyboard refreshing={pull.refreshing} onRefresh={pull.onRefresh}>
      <Stack.Screen options={{ title }} />
      <View style={{ gap: 8 }}>
        <SupportStatusChip status={request.status} />
        <Text variant="title">{request.subject}</Text>
        <Text tone="secondary">{supportStatusHint(request.status)}</Text>
        <Text variant="small" tone="muted">
          Updated {formatDateTime(request.updated_at || request.created_at)}
        </Text>
      </View>

      <View style={{ gap: 10 }} accessibilityRole="list">
        {request.messages.map((message, index) => {
          const team = message.kind === "team";
          return (
            <View
              key={`${message.created_at}-${index}`}
              style={{
                alignSelf: team ? "flex-start" : "flex-end",
                maxWidth: "92%",
                padding: 12,
                gap: 4,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: team ? colors.accent : colors.line,
                backgroundColor: team ? colors.accentSoft : colors.panel,
              }}
            >
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <Text variant="label" tone={team ? "accent" : "default"}>
                  {message.author || (team ? "GoWorkora support" : "You")}
                </Text>
                <Text variant="small" tone="muted">
                  {formatDateTime(message.created_at)}
                </Text>
              </View>
              <Text selectable>{message.body}</Text>
              {index === attachmentIndex ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open attachment ${attachmentDisplayName(request)}`}
                  disabled={!request.attachment_url}
                  onPress={() => (request.attachment_url ? void WebBrowser.openBrowserAsync(request.attachment_url) : undefined)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    marginTop: 6,
                    padding: 10,
                    borderWidth: 1,
                    borderColor: colors.line,
                    borderRadius: radius.sm,
                    backgroundColor: pressed ? colors.panelHover : colors.bgElev,
                  })}
                >
                  <Icon name="document" size={18} color={colors.text2} />
                  <View style={{ flex: 1 }}>
                    <Text variant="label" numberOfLines={1}>
                      {attachmentDisplayName(request)}
                    </Text>
                    <Text variant="small" tone="muted">
                      {request.attachment_url ? "Attachment · tap to open" : "Could not be loaded right now"}
                    </Text>
                  </View>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>

      {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
      {canReply ? (
        <View style={{ gap: 10 }}>
          <TextField label="Your reply" value={reply} onChangeText={setReply} multiline maxLength={4000} />
          <Button title="Send reply" icon="send" loadingTitle="Sending…" loading={send.isPending} disabled={!reply.trim()} onPress={() => send.mutate()} />
        </View>
      ) : (
        <Button title="Start a new request" variant="outline" onPress={() => router.replace("/support/new")} />
      )}
    </Screen>
  );
}
