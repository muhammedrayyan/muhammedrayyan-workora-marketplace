import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { listSavedTalentIds, loadPublicFreelancerProfile, loadRecruitingJobs, talentKeys, toggleSavedTalent } from "@/api/talent";
import { Chip, Notice } from "@/features/client/components/fields";
import { useClientAccess } from "@/features/client/hooks";
import { openConversation } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, Button, Card, EmptyState, LoadingState, Screen, StatusChip, Text } from "@/ui";

import { ContactSheet, InviteSheet, ReportSheet, type Person } from "./TalentSheets";
import { formatTalentRate, safePublicDisplayName, safePublicProfessionalTitle, statusLabel } from "./talentRules";

const AVAILABILITY_LABELS: Record<string, string> = { available: "Available now", limited: "Limited availability", unavailable: "Not available" };

/** Public freelancer profile (web mountPublicFreelancerProfile) with Save, Invite, Message and Report. */
export function TalentProfileScreen({ slug }: { slug: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors, radius } = useTheme();
  const access = useClientAccess();
  const profile = useQuery({ queryKey: talentKeys.profile(userId, slug), queryFn: () => loadPublicFreelancerProfile(slug) });
  const saved = useQuery({ queryKey: talentKeys.saved(userId), queryFn: listSavedTalentIds });
  const jobs = useQuery({ queryKey: talentKeys.recruitingJobs(userId), queryFn: () => loadRecruitingJobs(userId, access.data!), enabled: Boolean(access.data?.canRecruit) });
  const [status, setStatus] = useState<{ tone: "success" | "error" | "info"; message: string } | null>(null);
  const [inviting, setInviting] = useState<Person | null>(null);
  const [contacting, setContacting] = useState<Person | null>(null);
  const [reporting, setReporting] = useState<{ id: string; label: string; type: "freelancer" } | null>(null);

  const data = profile.data;
  const isSaved = data ? (saved.data?.has(data.user_id) ?? false) : false;
  const save = useMutation({
    mutationFn: () => toggleSavedTalent(data!.user_id, isSaved),
    onSuccess: () => {
      setStatus({ tone: "success", message: isSaved ? "Removed from saved talent." : "Saved to your talent list." });
      void queryClient.invalidateQueries({ queryKey: ["talent", userId] });
    },
    onError: (error) => setStatus({ tone: "error", message: errorMessage(error) }),
  });

  if (profile.isPending)
    return (
      <Shell>
        <LoadingState label="Fetching approved public information only…" />
      </Shell>
    );
  if (!data)
    return (
      <Shell>
        <EmptyState icon="person" title="Profile not found" body="This profile is private, incomplete, or unavailable." />
      </Shell>
    );

  const name = safePublicDisplayName(data.display_name);
  const title = safePublicProfessionalTitle(data.professional_title);
  const canRecruit = Boolean(access.data?.canRecruit);
  const jobList = jobs.data ?? [];
  const meta = [
    data.primary_category,
    data.years_experience == null ? "" : `${Number(data.years_experience)} years experience`,
    data.public_location ? `◎ ${data.public_location}` : "",
    data.availability_status ? AVAILABILITY_LABELS[data.availability_status] || statusLabel(data.availability_status) : "",
  ].filter(Boolean) as string[];

  return (
    <>
      <Stack.Screen options={{ title: name }} />
      <Screen edges={["left", "right", "bottom"]} refreshing={profile.isRefetching} onRefresh={() => void profile.refetch()}>
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <Avatar name={name} uri={data.avatarUrl} size={72} />
            <View style={{ flex: 1, gap: 4 }}>
              <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                {data.is_demo ? <StatusChip label="Demo" tone="info" /> : null}
                {data.is_verified ? <StatusChip label="✓ Identity verified" tone="success" dot={false} /> : null}
              </View>
              <Text variant="title">{name}</Text>
              <Text tone="secondary">{title}</Text>
            </View>
          </View>
          {data.is_demo ? (
            <Text variant="small" tone="muted">
              Fictional demonstration profile — not a real freelancer or customer.
            </Text>
          ) : null}
          {meta.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {meta.map((item) => (
                <Chip key={item} label={item} />
              ))}
            </View>
          ) : null}
          <Text variant="heading" tone="accent">{formatTalentRate(data.hourly_rate_minor, data.currency)}</Text>
          {status ? <Notice tone={status.tone} message={status.message} onDismiss={() => setStatus(null)} /> : null}
          <Button title="Message professional" icon="messages" onPress={() => setContacting({ user_id: data.user_id, name, title })} />
          {canRecruit ? (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button
                title={isSaved ? "Saved" : "Save"}
                icon={isSaved ? "heartFill" : "heart"}
                variant="outline"
                style={{ flex: 1, borderColor: isSaved ? colors.accent : undefined }}
                loading={save.isPending}
                accessibilityState={{ selected: isSaved }}
                onPress={() => save.mutate()}
              />
              <Button
                title="Invite to a task"
                icon="invite"
                variant="outline"
                style={{ flex: 1 }}
                disabled={!jobList.length}
                accessibilityHint={jobList.length ? "Invite this professional to one of your open tasks" : "Publish an open task first"}
                onPress={() => setInviting({ user_id: data.user_id, name })}
              />
            </View>
          ) : null}
          {canRecruit && jobs.data && !jobList.length ? (
            <Text variant="small" tone="muted">
              Publish an open task to invite this professional.
            </Text>
          ) : null}
          {data.user_id !== userId ? <Button title="Report profile" icon="flag" variant="ghost" onPress={() => setReporting({ id: data.user_id, label: name, type: "freelancer" })} /> : null}
        </Card>

        <Card>
          <Text variant="heading">About</Text>
          <Text tone="secondary">{data.bio}</Text>
        </Card>
        {data.skills.length ? (
          <Card>
            <Text variant="heading">Skills</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {data.skills.map((skill) => (
                <Chip key={skill} label={skill} />
              ))}
            </View>
          </Card>
        ) : null}
        {data.workHistory.length ? (
          <Card>
            <Text variant="heading">Work history</Text>
            {data.workHistory.map((item, index) => (
              <View key={`${item.company_name}-${index}`} style={{ gap: 2 }}>
                <Text variant="bodyStrong">{item.job_title}</Text>
                <Text variant="small" tone="secondary">
                  {item.company_name}
                </Text>
                {item.description ? (
                  <Text variant="small" tone="muted">
                    {item.description}
                  </Text>
                ) : null}
              </View>
            ))}
          </Card>
        ) : null}
        {data.languages.length ? (
          <Card>
            <Text variant="heading">Languages</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {data.languages.map((item) => (
                <Chip key={item.language_name} label={`${item.language_name}${item.proficiency_level ? ` · ${statusLabel(item.proficiency_level)}` : ""}`} />
              ))}
            </View>
          </Card>
        ) : null}
        {data.portfolio.length ? (
          <Card>
            <Text variant="heading">Portfolio</Text>
            {data.portfolio.map((item) => (
              <View key={item.id} style={{ gap: 6 }}>
                {item.url ? (
                  <Image source={{ uri: item.url }} style={{ width: "100%", aspectRatio: 16 / 10, borderRadius: radius.sm, backgroundColor: colors.panel2 }} contentFit="cover" accessibilityLabel={`${item.title} project`} />
                ) : null}
                <Text variant="bodyStrong">{item.title}</Text>
                {item.description ? (
                  <Text variant="small" tone="secondary">
                    {item.description}
                  </Text>
                ) : null}
              </View>
            ))}
          </Card>
        ) : null}
      </Screen>

      <InviteSheet
        person={inviting}
        jobs={jobList}
        onClose={() => setInviting(null)}
        onSent={(message) => {
          setInviting(null);
          setStatus({ tone: "success", message });
        }}
      />
      <ContactSheet
        person={contacting}
        onClose={() => setContacting(null)}
        onStarted={(conversationId) => {
          setContacting(null);
          openConversation(router, conversationId);
        }}
      />
      <ReportSheet subject={reporting} onClose={() => setReporting(null)} />
    </>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Stack.Screen options={{ title: "Profile" }} />
      <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
        {children}
      </Screen>
    </>
  );
}
