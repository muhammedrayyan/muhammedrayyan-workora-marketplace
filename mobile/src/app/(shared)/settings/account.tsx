import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import {
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_VISIBILITY_OPTIONS,
  loadAccountSettings,
  requestAccountChange,
  saveAccountSettings,
  validateAccountSettings,
  type AccountRequestType,
} from "@/api/settings";
import { useAuth } from "@/features/auth/AuthProvider";
import { ChoiceField, Panel, StatusNote } from "@/features/settings/components";
import { countryChoices, timezoneChoiceList } from "@/features/settings/regionChoices";
import { ReverifyPanel } from "@/features/settings/ReverifyPanel";
import { useSeededForm } from "@/features/settings/useSeededForm";
import { Button, ErrorState, LoadingState, Screen, Text, TextField, useConfirm, useToast } from "@/ui";
import { usePullRefresh } from "@/lib/usePullRefresh";

type Status = { message: string; tone: "info" | "success" | "error" };

/** Account settings + account lifecycle requests (web: accountSettingsPage). */
export default function AccountSettings() {
  const { user, refreshProfile } = useAuth();
  const userId = user?.id ?? "";
  const email = user?.email ?? "";
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const key = [...queryKeys.settings(userId), "account"] as const;
  const query = useQuery({ queryKey: key, queryFn: () => loadAccountSettings(userId), enabled: Boolean(userId) });
  const { form, update } = useSeededForm(query.data, (data) => ({
    displayName: data.display_name || data.full_name || "",
    timezone: data.timezone || "UTC",
    countryCode: data.country_code || "",
    profileVisibility: data.profile_visibility || "marketplace",
  }));
  const [status, setStatus] = useState<Status | null>(null);
  const [reason, setReason] = useState("");
  const [reverify, setReverify] = useState<AccountRequestType | null>(null);
  // Messages while the "Confirm it’s you" sheet is open are shown inside it.
  const [reverifyStatus, setReverifyStatus] = useState<Status | null>(null);
  const [requesting, setRequesting] = useState<AccountRequestType | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      if (!form) return;
      const problem = validateAccountSettings(form);
      if (problem) throw new Error(problem);
      await saveAccountSettings(userId, form);
    },
    onMutate: () => setStatus({ message: "Saving account settings…", tone: "info" }),
    onSuccess: async () => {
      setStatus({ message: "Account settings saved.", tone: "success" });
      toast.show("Account settings saved.");
      await Promise.all([queryClient.invalidateQueries({ queryKey: key }), refreshProfile(), queryClient.invalidateQueries({ queryKey: queryKeys.profileDomain(userId) })]);
    },
    onError: (cause) =>
      setStatus({ message: cause instanceof Error && !("original" in cause) ? cause.message : errorMessage(cause, "Your account settings could not be saved."), tone: "error" }),
  });

  async function submitRequest(requestType: AccountRequestType) {
    setRequesting(requestType);
    try {
      const outcome = await requestAccountChange(requestType, reason);
      if (outcome.kind === "needs_verification") {
        setReverifyStatus({ message: outcome.message, tone: "info" });
        setReverify(requestType);
        return;
      }
      setReverify(null);
      setReverifyStatus(null);
      setStatus({ message: outcome.message, tone: "success" });
      toast.show(outcome.message);
      await queryClient.invalidateQueries({ queryKey: queryKeys.accountRequests(userId) });
    } catch (cause) {
      const failure = { message: errorMessage(cause, "The account request could not be submitted."), tone: "error" as const };
      if (reverify) setReverifyStatus(failure);
      else setStatus(failure);
    } finally {
      setRequesting(null);
    }
  }

  async function startRequest(requestType: AccountRequestType) {
    const ok = await confirm({
      title: `Submit an account ${requestType} request?`,
      message: "Existing financial and audit records will be retained.",
      confirmLabel: "Submit request",
      destructive: true,
    });
    if (ok) await submitRequest(requestType);
  }

  const pull = usePullRefresh(query.refetch);
  if (query.isError && !query.data) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title: "Account settings" }} />
        <ErrorState message={errorMessage(query.error, "Your account details could not be loaded.")} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }
  if (!form || !query.data) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title: "Account settings" }} />
        <LoadingState label="Loading account settings…" />
      </Screen>
    );
  }

  return (
    <Screen edges={["left", "right", "bottom"]} keyboard refreshing={pull.refreshing} onRefresh={pull.onRefresh}>
      <Stack.Screen options={{ title: "Account settings" }} />
      {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
      <Panel kicker="Profile preferences">
        <Text>
          Account status: <Text variant="bodyStrong">{ACCOUNT_STATUS_LABELS[String(query.data.account_status)] || "Unknown"}</Text>
        </Text>
        <TextField
          label="Display name"
          value={form.displayName}
          onChangeText={(displayName) => update({ displayName })}
          autoComplete="name"
          textContentType="name"
          maxLength={120}
        />
        <ChoiceField label="Timezone" value={form.timezone} choices={timezoneChoiceList(form.timezone)} onChange={(timezone) => update({ timezone })} />
        <ChoiceField label="Country" value={form.countryCode} choices={countryChoices(form.countryCode)} onChange={(countryCode) => update({ countryCode })} />
        <ChoiceField
          label="Profile visibility"
          value={form.profileVisibility}
          choices={ACCOUNT_VISIBILITY_OPTIONS}
          onChange={(profileVisibility) => update({ profileVisibility })}
        />
        <Button title="Save account settings" loadingTitle="Saving…" loading={save.isPending} onPress={() => save.mutate()} />
      </Panel>

      <Panel kicker="Account lifecycle" title="Deactivate or request deletion">
        <Text tone="secondary">
          Our team reviews each request. Finish or close any active contracts first. Payment and contract records are kept where the law requires it.
        </Text>
        <TextField label="Reason (optional)" value={reason} onChangeText={setReason} multiline maxLength={2000} />
        <View style={{ gap: 8 }}>
          <Button
            title="Request deactivation"
            variant="outline"
            loading={requesting === "deactivation"}
            disabled={Boolean(requesting)}
            onPress={() => void startRequest("deactivation")}
          />
          <Button
            title="Request deletion review"
            variant="danger"
            loading={requesting === "deletion"}
            disabled={Boolean(requesting)}
            onPress={() => void startRequest("deletion")}
          />
        </View>
      </Panel>

      <ReverifyPanel
        visible={Boolean(reverify)}
        message={reverifyStatus}
        requestType={reverify ?? "account"}
        email={email}
        onStatus={(message, tone) => setReverifyStatus({ message, tone })}
        onCancel={() => {
          setReverify(null);
          setReverifyStatus(null);
        }}
        // A fresh sign-in now carries a recent authentication: submit straight away.
        onVerified={() => (reverify ? submitRequest(reverify) : Promise.resolve())}
      />
    </Screen>
  );
}
