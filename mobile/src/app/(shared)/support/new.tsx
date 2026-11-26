import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import {
  SUPPORT_ATTACHMENT_HINT,
  SUPPORT_CATEGORIES,
  SUPPORT_DOCUMENT_TYPES,
  createSupportRequest,
  validateSupportAttachment,
  validateSupportRequest,
} from "@/api/support";
import { useAuth } from "@/features/auth/AuthProvider";
import { ChoiceField, Panel, StatusNote } from "@/features/settings/components";
import { formatFileSize, pickDocument, type PickedFile } from "@/lib/files";
import { Button, ListRow, Screen, Text, TextField, useToast } from "@/ui";

/** New support request (web: #support-form). "Report a problem" opens this with category=technical. */
export default function NewSupportRequest() {
  const params = useLocalSearchParams<{ category?: string; report?: string; reference?: string }>();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userId = user?.id ?? "";
  const initialCategory = SUPPORT_CATEGORIES.some((item) => item.value === params.category) ? String(params.category) : "account";
  const [category, setCategory] = useState(initialCategory);
  const [relatedReference, setRelatedReference] = useState(typeof params.reference === "string" ? params.reference : "");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [attachment, setAttachment] = useState<PickedFile | null>(null);
  const [status, setStatus] = useState<{ message: string; tone: "info" | "success" | "error" } | null>(null);
  const reporting = params.report === "1";

  async function chooseFile() {
    try {
      const file = await pickDocument({ types: SUPPORT_DOCUMENT_TYPES });
      if (!file) return;
      const problem = validateSupportAttachment(file);
      if (problem) {
        setStatus({ message: problem, tone: "error" });
        return;
      }
      setStatus(null);
      setAttachment(file);
    } catch {
      setStatus({ message: "The attachment could not be opened. Try another file.", tone: "error" });
    }
  }

  const submit = useMutation({
    mutationFn: async () => {
      const input = { category, subject, description, relatedReference, attachment };
      const problem = validateSupportRequest(input);
      if (problem) throw Object.assign(new Error(problem), { member: true });
      return createSupportRequest(userId, input);
    },
    onMutate: () => setStatus({ message: "Submitting your support request…", tone: "info" }),
    onSuccess: async (created) => {
      toast.show(`Support request ${created.reference_code} was submitted.`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.support(userId) });
      // Show the new request straight away (web: refreshList({ openNewest: true })).
      router.replace({ pathname: "/support/[id]", params: { id: created.id } });
    },
    onError: (cause) =>
      setStatus({
        message: (cause as { member?: boolean }).member ? (cause as Error).message : errorMessage(cause, "The support request could not be submitted."),
        tone: "error",
      }),
  });

  return (
    <Screen edges={["left", "right", "bottom"]} keyboard>
      <Stack.Screen options={{ title: reporting ? "Report a problem" : "New support request" }} />
      {reporting ? (
        <Text tone="secondary">
          Tell us what went wrong in the app: what you tapped, what you expected and what happened. A screenshot helps.
        </Text>
      ) : null}
      {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
      <Panel title="New support request">
        <ChoiceField label="Category" value={category} choices={SUPPORT_CATEGORIES} onChange={setCategory} />
        <TextField label="Related reference (optional)" value={relatedReference} onChangeText={setRelatedReference} maxLength={180} autoCapitalize="none" />
        <TextField label="Subject" value={subject} onChangeText={setSubject} maxLength={180} />
        <TextField label="Details" value={description} onChangeText={setDescription} multiline maxLength={10000} style={{ minHeight: 150 }} />
        <View style={{ gap: 6 }}>
          <Text variant="label" tone="secondary">
            Attachment
          </Text>
          <Text variant="small" tone="muted">
            {SUPPORT_ATTACHMENT_HINT}
          </Text>
          {attachment ? (
            <ListRow
              icon="document"
              title={attachment.name}
              subtitle={formatFileSize(attachment.size) || attachment.type}
              trailing={<Button title="Remove" variant="ghost" size="sm" fullWidth={false} onPress={() => setAttachment(null)} />}
            />
          ) : (
            <Button title="Choose a file" icon="attach" variant="outline" size="sm" fullWidth={false} onPress={() => void chooseFile()} />
          )}
        </View>
        <Button title="Submit support request" loadingTitle="Submitting…" loading={submit.isPending} onPress={() => submit.mutate()} />
      </Panel>
    </Screen>
  );
}
