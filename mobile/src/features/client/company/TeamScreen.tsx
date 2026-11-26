import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import {
  companyKeys,
  inviteCompanyMember,
  listCompanyInvitations,
  listCompanyMembers,
  listMyCompanyInvitations,
  loadCompanyContext,
  respondCompanyInvitation,
  revokeCompanyInvitation,
  updateCompanyMemberAccess,
  type CompanyMember,
} from "@/api/company";
import { errorMessage } from "@/api/errors";
import { Notice, SectionTitle, SelectField } from "@/features/client/components/fields";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, StatusChip, Text, TextField, useConfirm, useToast } from "@/ui";
import { formatDate } from "@/utils/format";

import { COMPANY_COPY, COMPANY_ROLE_LABELS, INVITATION_STATUS_LABELS, MEMBER_ROLE_OPTIONS, MEMBER_STATUS_LABELS, inviteRoleOptions } from "./companyRules";

/** Company members and invitations (web account-pages companyMembersPage). */
export function TeamScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const queryClient = useQueryClient();
  const context = useQuery({ queryKey: companyKeys.profile(userId), queryFn: () => loadCompanyContext(userId) });
  const companyId = context.data?.company?.id ?? "";
  const role = context.data?.membership?.role ?? (context.data?.company?.owner_user_id === userId ? "owner" : null);
  const canManage = role === "owner" || role === "admin";
  const members = useQuery({ queryKey: companyKeys.members(userId, companyId), queryFn: () => listCompanyMembers(companyId), enabled: Boolean(companyId) });
  const invitations = useQuery({ queryKey: [...companyKeys.members(userId, companyId), "invitations"], queryFn: () => listCompanyInvitations(companyId), enabled: Boolean(companyId) && canManage });
  const mine = useQuery({ queryKey: companyKeys.myInvitations(userId), queryFn: listMyCompanyInvitations });
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("hiring_manager");
  const [busy, setBusy] = useState<string | null>(null);
  const [alert, setAlert] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [edits, setEdits] = useState<Record<string, { role: string; status: string }>>({});

  async function run(key: string, action: () => Promise<unknown>, success: string) {
    setBusy(key);
    try {
      await action();
      await Promise.all([members.refetch(), invitations.refetch(), mine.refetch()]);
      void queryClient.invalidateQueries({ queryKey: ["company", userId] });
      setAlert({ tone: "success", message: success });
      toast.show(success);
      return true;
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  const myInvites = mine.data?.length ? (
    <Card>
      <SectionTitle kicker="Invitations" title={`You’re invited to join ${mine.data.length === 1 ? "a company" : "companies"}`} body="Joining gives you the access that comes with the role below. The company’s owner and administrators can change or remove it later." />
      {mine.data.map((invite) => (
        <View key={invite.id} style={{ gap: 6 }}>
          <Text variant="bodyStrong">{invite.company_name}</Text>
          <Text variant="small" tone="muted">{`${invite.invited_by_name} invited you as ${COMPANY_ROLE_LABELS[invite.role] || "Member"} · Expires ${formatDate(invite.expires_at)}`}</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button title="Accept" size="sm" fullWidth={false} loading={busy === `mine:${invite.id}:1`} onPress={() => void run(`mine:${invite.id}:1`, () => respondCompanyInvitation(invite.id, true), "You’ve joined the company.")} />
            <Button title="Decline" variant="outline" size="sm" fullWidth={false} loading={busy === `mine:${invite.id}:0`} onPress={() => void run(`mine:${invite.id}:0`, () => respondCompanyInvitation(invite.id, false), "Invitation declined.")} />
          </View>
        </View>
      ))}
    </Card>
  ) : null;

  let body: React.ReactNode = null;
  if (context.error) body = <ErrorState message="Company membership information could not be loaded." onRetry={() => void context.refetch()} />;
  else if (!context.data) body = <LoadingState label="Loading company members…" />;
  else if (!context.data.company)
    body = (
      <>
        {myInvites}
        <EmptyState icon="company" title="No company profile yet" body={COMPANY_COPY.noCompanyTeam} actionTitle="Create company profile" onAction={() => router.push(clientRoutes.company, ANCHOR)} />
      </>
    );
  if (body)
    return (
      <>
        <Stack.Screen options={{ title: "Company members" }} />
        <Screen edges={["left", "right", "bottom"]}>{body}</Screen>
      </>
    );

  const memberRow = (member: CompanyMember) => {
    const editable = canManage && !members.error && member.role !== "owner" && member.user_id !== userId && member.status !== "removed";
    const edit = edits[member.user_id] ?? { role: member.role, status: member.status };
    const name = member.user_id === userId ? `${member.display_name || "You"} (you)` : member.display_name || "Company member";
    return (
      <View key={member.user_id} style={{ gap: 8, paddingVertical: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">{name}</Text>
            <Text variant="small" tone="muted">{`Added ${formatDate(member.created_at)}`}</Text>
          </View>
          {editable ? null : (
            <View style={{ alignItems: "flex-end", gap: 2 }}>
              <StatusChip label={COMPANY_ROLE_LABELS[member.role] || "Member"} tone="neutral" dot={false} />
              <Text variant="small" tone="muted">
                {member.status === "removed" ? "Removed · invite them again to bring them back" : MEMBER_STATUS_LABELS[member.status] || "Active"}
              </Text>
            </View>
          )}
        </View>
        {editable ? (
          <>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <SelectField label="Role" value={edit.role} onChange={(value) => setEdits({ ...edits, [member.user_id]: { ...edit, role: value } })} options={MEMBER_ROLE_OPTIONS.map(([value, label]) => ({ value, label }))} />
              </View>
              <View style={{ flex: 1 }}>
                <SelectField
                  label="Status"
                  value={edit.status}
                  onChange={(value) => setEdits({ ...edits, [member.user_id]: { ...edit, status: value } })}
                  options={["active", "suspended", "removed"].map((value) => ({ value, label: MEMBER_STATUS_LABELS[value] ?? value }))}
                />
              </View>
            </View>
            <Button
              title="Save access"
              variant="outline"
              size="sm"
              loading={busy === `member:${member.user_id}`}
              disabled={edit.role === member.role && edit.status === member.status}
              onPress={() => void run(`member:${member.user_id}`, () => updateCompanyMemberAccess(companyId, member.user_id, edit.role, edit.status), COMPANY_COPY.accessUpdated)}
            />
          </>
        ) : null}
      </View>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: "Company members" }} />
      <Screen edges={["left", "right", "bottom"]} keyboard refreshing={members.isRefetching} onRefresh={() => void Promise.all([members.refetch(), invitations.refetch(), mine.refetch()])}>
        {myInvites}
        {alert ? <Notice tone={alert.tone} message={alert.message} onDismiss={() => setAlert(null)} /> : null}
        <Card>
          <SectionTitle kicker={context.data?.company?.name} title={COMPANY_COPY.teamTitle} body={COMPANY_COPY.teamBody} />
          {members.error ? <Notice tone="error" message="Company members could not be loaded." /> : null}
          {members.data ? (members.data.length ? members.data.map(memberRow) : <Text tone="muted">No team members yet.</Text>) : members.error ? null : <LoadingState />}
        </Card>

        {canManage ? (
          <>
            <Card>
              <SectionTitle kicker="Invitations" title="Pending invitations" />
              {invitations.error ? (
                <Notice tone="error" message="Invitations could not be loaded." />
              ) : !invitations.data ? (
                <LoadingState />
              ) : invitations.data.length ? (
                invitations.data.map((invite) => (
                  <View key={invite.id} style={{ gap: 6, paddingVertical: 4 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                        {invite.email}
                      </Text>
                      <StatusChip label={INVITATION_STATUS_LABELS[invite.status] || "Pending"} tone={invite.status === "pending" ? "accent" : "neutral"} />
                    </View>
                    <Text variant="small" tone="muted">
                      {`${COMPANY_ROLE_LABELS[invite.role] || "Member"} · invited by ${invite.invited_by_name} on ${formatDate(invite.created_at)}${invite.status === "pending" ? ` · expires ${formatDate(invite.expires_at)}` : ""}`}
                    </Text>
                    {invite.status === "pending" ? (
                      <Button
                        title="Cancel invitation"
                        variant="ghost"
                        size="sm"
                        fullWidth={false}
                        loading={busy === `revoke:${invite.id}`}
                        onPress={async () => {
                          if (await confirm(COMPANY_COPY.revokeConfirm)) void run(`revoke:${invite.id}`, () => revokeCompanyInvitation(invite.id), COMPANY_COPY.revoked);
                        }}
                      />
                    ) : null}
                  </View>
                ))
              ) : (
                <Text tone="muted">No open invitations.</Text>
              )}
            </Card>
            <Card>
              <SectionTitle kicker="Add a teammate" title={COMPANY_COPY.inviteTitle} body={COMPANY_COPY.inviteBody} />
              <TextField label="Email address" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={320} />
              <SelectField label="Company role" value={inviteRole} onChange={setInviteRole} options={inviteRoleOptions(role).map(([value, label]) => ({ value, label }))} />
              <Button
                title="Send invitation"
                loading={busy === "invite"}
                loadingTitle="Sending invitation…"
                disabled={!email.trim()}
                onPress={async () => {
                  const address = email.trim();
                  if (await run("invite", () => inviteCompanyMember(companyId, address, inviteRole), COMPANY_COPY.inviteSent(address))) setEmail("");
                }}
              />
            </Card>
          </>
        ) : null}
        <Button title="Edit company profile" variant="ghost" onPress={() => router.push(clientRoutes.company, ANCHOR)} />
      </Screen>
    </>
  );
}
