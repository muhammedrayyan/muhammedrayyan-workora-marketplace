import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { chooseAccountRole, declineCompanyInvitation, joinInvitedCompany, previewMyCompanyInvitations } from "@/api/account";
import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import type { CompanyInvitationPreview } from "@/api/types";
import { useAuth } from "@/features/auth/AuthProvider";
import { useSignOut } from "@/features/auth/useSignOut";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, Screen, Text, useToast } from "@/ui";

type Role = "client" | "freelancer";

// Same options and wording as features/profile/role-choice.js.
const ROLE_OPTIONS: { role: Role; title: string; body: string; detail: string }[] = [
  { role: "freelancer", title: "I’m a freelancer", body: "Find work, send proposals and get paid for your skills.", detail: "5 short steps · about 8 minutes" },
  { role: "client", title: "I’m hiring", body: "Post tasks, invite freelancers and manage contracts in one place.", detail: "4 short steps · about 4 minutes" },
];

const COMPANY_ROLE_LABELS: Record<string, string> = {
  admin: "Company administrator",
  hiring_manager: "Hiring manager",
  recruiter: "Recruiter",
  viewer: "Viewer",
  billing: "Billing",
  member: "Member",
};

/** First step after a new email is verified: choose Freelancer or Client (choose_account_role). */
export default function RoleChoice() {
  const { user, refreshProfile } = useAuth();
  const { signOut, signingOut } = useSignOut();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { colors, radius, fonts } = useTheme();
  const [selected, setSelected] = useState<Role | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const userId = user?.id ?? "";
  const invitationsKey = queryKeys.companyInvitations(userId);
  const invitations = useQuery({ queryKey: invitationsKey, queryFn: previewMyCompanyInvitations, enabled: Boolean(userId) });

  async function submit() {
    if (!selected) {
      setError("Choose Freelancer or Client to continue.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await chooseAccountRole(selected);
      toast.show("Account type saved");
      await refreshProfile();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function join(invite: CompanyInvitationPreview) {
    setBusy(true);
    setError("");
    try {
      await joinInvitedCompany(invite.id);
      toast.show(`Joined ${invite.company_name}`);
      await refreshProfile();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function decline(invite: CompanyInvitationPreview) {
    setBusy(true);
    setError("");
    try {
      await declineCompanyInvitation(invite.id);
      queryClient.setQueryData<CompanyInvitationPreview[]>(invitationsKey, (list) => (list ?? []).filter((item) => item.id !== invite.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const invites = invitations.data ?? [];
  return (
    <Screen refreshing={invitations.isRefetching} onRefresh={() => void refreshProfile().then(() => invitations.refetch())}>
      <View style={{ gap: 6 }}>
        <Text variant="kicker" tone="accent">
          Email verified{user?.email ? ` · ${user.email}` : ""}
        </Text>
        <Text variant="display" accessibilityRole="header">
          How will you use GoWorkora?
        </Text>
        <Text tone="secondary">Choose one to set up your profile. Your progress is saved after every step, so you can finish later.</Text>
      </View>

      {invites.length ? (
        <View style={{ gap: 12 }}>
          {invites.map((invite) => (
            <Card key={invite.id} tone="accent">
              <Text variant="bodyStrong">
                You’ve been invited to join {invite.company_name} as {COMPANY_ROLE_LABELS[invite.role] || "a member"}
              </Text>
              <Text variant="small" tone="secondary">
                {invite.invited_by_name} invited you. Joining sets you up as a client in their company workspace.
              </Text>
              <Button title={`Join ${invite.company_name}`} disabled={busy} onPress={() => void join(invite)} />
              <Button title="Decline" variant="outline" disabled={busy} onPress={() => void decline(invite)} />
            </Card>
          ))}
          <Text variant="small" tone="muted">
            Not what you expected? Decline and choose how you’ll use GoWorkora below.
          </Text>
        </View>
      ) : null}

      <View accessibilityRole="radiogroup" style={{ gap: 12 }}>
        {ROLE_OPTIONS.map((option) => {
          const isSelected = selected === option.role;
          return (
            <Pressable
              key={option.role}
              accessibilityRole="radio"
              accessibilityState={{ checked: isSelected, disabled: busy }}
              disabled={busy}
              onPress={() => {
                setSelected(option.role);
                setError("");
              }}
              style={[
                styles.option,
                {
                  borderRadius: radius.md,
                  backgroundColor: isSelected ? colors.accentSoft : colors.panel,
                  borderColor: isSelected ? colors.accent : colors.line,
                },
              ]}
            >
              <View style={[styles.mark, { backgroundColor: isSelected ? colors.accent : colors.panel2 }]}>
                <Text style={{ fontFamily: fonts.semibold, color: isSelected ? colors.accentInk : colors.text }}>
                  {option.role === "client" ? "C" : "F"}
                </Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text variant="heading">{option.title}</Text>
                <Text tone="secondary">{option.body}</Text>
                <Text variant="mono" tone="muted">
                  {option.detail}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <Text variant="small" tone="muted">
        You can’t switch account type later, so pick the one that fits how you’ll mostly use GoWorkora.
      </Text>
      {error ? (
        <Text tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button
        title={selected ? `Continue as ${selected === "client" ? "a client" : "a freelancer"}` : "Choose an option to continue"}
        loadingTitle="Saving…"
        loading={busy}
        disabled={!selected}
        onPress={() => void submit()}
      />
      <Button title="Sign out" variant="ghost" loading={signingOut} onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: "row", gap: 14, padding: 16, borderWidth: 1 },
  mark: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
});
