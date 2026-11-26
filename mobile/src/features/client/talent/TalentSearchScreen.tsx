import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { listSavedTalentIds, listTalentSkills, loadRecruitingJobs, searchFreelancers, talentKeys, toggleSavedTalent, type TalentResult } from "@/api/talent";
import { Sheet } from "@/features/client/components/Sheet";
import { Chip, Notice, SelectField, SwitchRow } from "@/features/client/components/fields";
import { useClientAccess } from "@/features/client/hooks";
import { ANCHOR, clientRoutes, openConversation } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, Button, Card, EmptyState, ErrorState, Icon, Screen, SegmentedTabs, SkeletonCard, Text, TextField } from "@/ui";

import { ContactSheet, InviteSheet, type Person } from "./TalentSheets";
import {
  EMPTY_TALENT_FILTERS,
  TALENT_AVAILABILITY,
  TALENT_CURRENCIES,
  TALENT_EXPERIENCE_LEVELS,
  TALENT_PAGE_SIZE,
  TALENT_RATING_OPTIONS,
  TALENT_SORTS,
  TALENT_SORT_LABELS,
  TALENT_TIMEZONE_REGIONS,
  activeTalentFilterCount,
  formatTalentRate,
  safePublicDisplayName,
  safePublicProfessionalTitle,
  statusLabel,
  talentTimezoneRegion,
  timezoneLabel,
  timezoneRangeForRegion,
  type TalentFilters,
} from "./talentRules";

/** Find Talent (web renderDiscovery) for clients: search, filters, save, invite and message. */
export function TalentSearchScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  const access = useClientAccess();
  const [mode, setMode] = useState<"all" | "saved">("all");
  const [filters, setFilters] = useState<TalentFilters>(EMPTY_TALENT_FILTERS);
  const [draft, setDraft] = useState<TalentFilters>(EMPTY_TALENT_FILTERS);
  const [queryText, setQueryText] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error" | "info"; message: string } | null>(null);
  const [inviting, setInviting] = useState<Person | null>(null);
  const [contacting, setContacting] = useState<Person | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setFilters((current) => (current.query === queryText ? current : { ...current, query: queryText, page: 1 })), 350);
    return () => clearTimeout(timer);
  }, [queryText]);

  const savedOnly = mode === "saved";
  const search = useQuery({
    queryKey: talentKeys.search(userId, filters, savedOnly),
    queryFn: () => searchFreelancers(filters, savedOnly),
    placeholderData: keepPreviousData,
  });
  const skills = useQuery({ queryKey: talentKeys.skills(), queryFn: listTalentSkills, staleTime: 5 * 60_000 });
  const saved = useQuery({ queryKey: talentKeys.saved(userId), queryFn: listSavedTalentIds });
  const jobs = useQuery({
    queryKey: talentKeys.recruitingJobs(userId),
    queryFn: () => loadRecruitingJobs(userId, access.data!),
    enabled: Boolean(access.data),
  });
  const canRecruit = Boolean(access.data?.canRecruit);
  const jobList = jobs.data ?? [];

  const save = useMutation({
    mutationFn: ({ id, isSaved }: { id: string; isSaved: boolean }) => toggleSavedTalent(id, isSaved),
    onSuccess: (_, { isSaved }) => {
      setNotice({ tone: "success", message: isSaved ? "Removed from saved talent." : "Freelancer saved to your talent list." });
      void queryClient.invalidateQueries({ queryKey: ["talent", userId] });
    },
    onError: (error) => setNotice({ tone: "error", message: errorMessage(error) }),
  });

  const categories = useMemo(() => [...new Set((skills.data ?? []).map((item) => item.category).filter(Boolean) as string[])].sort(), [skills.data]);
  const total = search.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / TALENT_PAGE_SIZE));
  const filterCount = activeTalentFilterCount(filters);

  function applyDraft(next: TalentFilters) {
    setFilters({ ...next, query: filters.query, page: 1 });
    setFiltersOpen(false);
  }

  const card = (person: TalentResult) => {
    const name = safePublicDisplayName(person.display_name);
    const isSaved = saved.data?.has(person.user_id) ?? false;
    const rating = Number(person.average_rating);
    const contracts = Number(person.completed_contracts_count);
    return (
      <Card key={person.user_id} onPress={() => router.push(clientRoutes.talentProfile(person.profile_slug), ANCHOR)} accessibilityLabel={`${name}, view profile`}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Avatar name={name} uri={person.avatar_url} size={52} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading" numberOfLines={1}>
              {name}
              {person.is_verified ? " ✓" : ""}
            </Text>
            <Text variant="small" tone="secondary" numberOfLines={1}>
              {safePublicProfessionalTitle(person.professional_title)}
            </Text>
          </View>
          {canRecruit ? (
            <Button
              title=""
              icon={isSaved ? "heartFill" : "heart"}
              variant="ghost"
              size="sm"
              fullWidth={false}
              accessibilityLabel={`${isSaved ? "Remove" : "Save"} ${name}`}
              disabled={save.isPending}
              onPress={() => save.mutate({ id: person.user_id, isSaved })}
              style={isSaved ? { borderColor: colors.accent } : undefined}
            />
          ) : null}
        </View>
        {person.bio ? (
          <Text tone="secondary" numberOfLines={3}>
            {person.bio}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <Text variant="bodyStrong">{formatTalentRate(person.hourly_rate_minor, person.currency)}</Text>
          {rating > 0 ? <Text variant="small" tone="secondary">{`★ ${rating.toFixed(1)}`}</Text> : null}
          {contracts > 0 ? <Text variant="small" tone="secondary">{`${contracts} ${contracts === 1 ? "contract" : "contracts"}`}</Text> : null}
          {rating > 0 || contracts > 0 ? null : (
            <Text variant="small" tone="accent">
              New to GoWorkora
            </Text>
          )}
        </View>
        {person.skill_names.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {person.skill_names.slice(0, 5).map((skill) => (
              <Chip key={skill} label={skill} />
            ))}
          </View>
        ) : null}
        <Text variant="small" tone="muted">
          {[person.public_location || "Location private", timezoneLabel(person.timezone_offset_minutes), statusLabel(person.availability_status)].join(" · ")}
        </Text>
        {canRecruit ? (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title="Invite to job"
              icon="invite"
              size="sm"
              style={{ flex: 1 }}
              disabled={!jobList.length}
              accessibilityHint={jobList.length ? "Invite this professional to a company job" : "Publish an eligible company job first"}
              onPress={() => setInviting({ user_id: person.user_id, name })}
            />
            <Button
              title="Message"
              icon="messages"
              variant="outline"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => setContacting({ user_id: person.user_id, name, title: safePublicProfessionalTitle(person.professional_title) })}
            />
          </View>
        ) : access.data ? (
          <Text variant="small" tone="muted">
            Company viewer access
          </Text>
        ) : null}
      </Card>
    );
  };

  return (
    <Screen edges={["left", "right"]} refreshing={search.isRefetching && !search.isPlaceholderData} onRefresh={() => void search.refetch()}>
      <View style={{ gap: 4 }}>
        <Text variant="kicker" tone="accent">
          {savedOnly ? "Your shortlist" : "Freelancer discovery"}
        </Text>
        <Text variant="title">{savedOnly ? "Saved talent" : "Find professionals ready to help"}</Text>
        <Text tone="secondary">
          {savedOnly
            ? "Review the public profiles you saved and invite the right person to an open job."
            : "Browse public profiles from independent professionals and compare skills, rates and availability in one place."}
        </Text>
      </View>
      <SegmentedTabs
        value={mode}
        onChange={(value) => {
          setMode(value);
          setFilters((current) => ({ ...current, page: 1 }));
        }}
        segments={[
          { value: "all", label: "Discover" },
          { value: "saved", label: "Saved", count: saved.data?.size },
        ]}
      />
      <TextField label="Search professionals" value={queryText} onChangeText={setQueryText} placeholder="Search by title, skill, category, or name" autoCorrect={false} returnKeyType="search" />
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-end" }}>
        <View style={{ flex: 1 }}>
          <SelectField
            label="Sort by"
            value={filters.sort}
            onChange={(sort) => setFilters((current) => ({ ...current, sort, page: 1 }))}
            options={TALENT_SORTS.map((value) => ({ value, label: TALENT_SORT_LABELS[value] ?? value }))}
          />
        </View>
        <Button
          title={filterCount ? `Filters (${filterCount})` : "Filters"}
          icon="filter"
          variant="outline"
          fullWidth={false}
          style={{ alignSelf: "flex-end" }}
          onPress={() => {
            setDraft(filters);
            setFiltersOpen(true);
          }}
        />
      </View>

      {notice ? <Notice tone={notice.tone} message={notice.message} onDismiss={() => setNotice(null)} /> : null}
      {access.data && canRecruit && jobs.data && !jobList.length ? <Notice tone="info" message="Publish an open job to invite this professional." /> : null}

      {search.error ? (
        <ErrorState title="Talent search could not be loaded." message={errorMessage(search.error, "Talent search could not be loaded.")} onRetry={() => void search.refetch()} />
      ) : !search.data ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : (
        <>
          <Text variant="label" tone="secondary">
            {search.isFetching ? "Searching…" : `${total} ${total === 1 ? "professional" : "professionals"}`}
          </Text>
          {search.data.rows.length ? (
            search.data.rows.map(card)
          ) : (
            <EmptyState
              icon="talent"
              title={savedOnly ? "No saved professionals match" : "No professionals match these filters"}
              body="Try fewer filters, a broader keyword, or a different rate range."
              actionTitle="Clear filters"
              onAction={() => {
                setQueryText("");
                setFilters(EMPTY_TALENT_FILTERS);
              }}
            />
          )}
          {total > TALENT_PAGE_SIZE ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Button title="Previous" variant="outline" size="sm" fullWidth={false} disabled={filters.page <= 1} onPress={() => setFilters((current) => ({ ...current, page: Math.max(1, current.page - 1) }))} />
              <Text tone="secondary" style={{ flex: 1 }} align="center">
                {`Page ${filters.page} of ${pages}`}
              </Text>
              <Button title="Next" variant="outline" size="sm" fullWidth={false} disabled={filters.page >= pages} onPress={() => setFilters((current) => ({ ...current, page: Math.min(pages, current.page + 1) }))} />
            </View>
          ) : null}
        </>
      )}

      <Sheet
        visible={filtersOpen}
        title="Filters"
        onClose={() => setFiltersOpen(false)}
        footer={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Clear all" variant="outline" style={{ flex: 1 }} onPress={() => applyDraft(EMPTY_TALENT_FILTERS)} />
            <Button title="Show results" style={{ flex: 1 }} onPress={() => applyDraft(draft)} />
          </View>
        }
      >
        <SelectField
          label="Skill"
          value={draft.skillSlugs[0] ?? ""}
          onChange={(value) => setDraft({ ...draft, skillSlugs: value ? [value] : [] })}
          options={[{ value: "", label: "All skills" }, ...(skills.data ?? []).map((item) => ({ value: item.slug, label: item.name, hint: item.category ?? undefined }))]}
        />
        <SelectField label="Category" value={draft.category} onChange={(category) => setDraft({ ...draft, category })} options={[{ value: "", label: "All categories" }, ...categories.map((item) => ({ value: item, label: item }))]} />
        <SelectField
          label="Experience"
          value={draft.experience}
          onChange={(experience) => setDraft({ ...draft, experience })}
          options={[{ value: "", label: "Any experience" }, ...TALENT_EXPERIENCE_LEVELS.map((item) => ({ value: item, label: statusLabel(item) }))]}
        />
        <Text variant="label" tone="secondary">
          Hourly rate
        </Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <TextField label="Minimum hourly rate" value={draft.rateMin} onChangeText={(rateMin) => setDraft({ ...draft, rateMin })} keyboardType="decimal-pad" placeholder="Min" />
          </View>
          <View style={{ flex: 1 }}>
            <TextField label="Maximum hourly rate" value={draft.rateMax} onChangeText={(rateMax) => setDraft({ ...draft, rateMax })} keyboardType="decimal-pad" placeholder="Max" />
          </View>
        </View>
        <SelectField label="Rate currency" value={draft.currency} onChange={(currency) => setDraft({ ...draft, currency })} options={TALENT_CURRENCIES.map((item) => ({ value: item, label: item }))} />
        <TextField label="Country code" value={draft.country} onChangeText={(country) => setDraft({ ...draft, country: country.toUpperCase() })} maxLength={2} autoCapitalize="characters" placeholder="AU" />
        <TextField label="Region" value={draft.region} onChangeText={(region) => setDraft({ ...draft, region })} placeholder="Optional public region" />
        <SelectField
          label="Working region"
          value={talentTimezoneRegion(draft)}
          onChange={(region) => region !== "custom" && setDraft({ ...draft, ...timezoneRangeForRegion(region) })}
          options={[
            { value: "", label: "Any time zone" },
            ...TALENT_TIMEZONE_REGIONS.map(([key, label]) => ({ value: key, label })),
            ...(talentTimezoneRegion(draft) === "custom" ? [{ value: "custom", label: "Custom range" }] : []),
          ]}
        />
        <SelectField
          label="Availability"
          value={draft.availability}
          onChange={(availability) => setDraft({ ...draft, availability })}
          options={[{ value: "", label: "Any availability" }, ...TALENT_AVAILABILITY.map((item) => ({ value: item, label: statusLabel(item) }))]}
        />
        <SelectField
          label="Minimum rating"
          value={draft.minimumRating}
          onChange={(minimumRating) => setDraft({ ...draft, minimumRating })}
          options={[{ value: "", label: "Any rating" }, ...TALENT_RATING_OPTIONS.map((item) => ({ value: item, label: `${item}+` }))]}
        />
        <TextField
          label="Completed contracts"
          value={draft.minimumContracts}
          onChangeText={(value) => setDraft({ ...draft, minimumContracts: value.replace(/[^0-9]/g, "") })}
          keyboardType="number-pad"
        />
        <SwitchRow label="Verified profiles only" value={draft.verified} onChange={(verified) => setDraft({ ...draft, verified })} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="info" size={14} color={colors.text3} />
          <Text variant="small" tone="muted">
            Filters apply when you tap Show results.
          </Text>
        </View>
      </Sheet>

      <InviteSheet
        person={inviting}
        jobs={jobList}
        onClose={() => setInviting(null)}
        onSent={(message) => {
          setInviting(null);
          setNotice({ tone: "success", message });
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
    </Screen>
  );
}
