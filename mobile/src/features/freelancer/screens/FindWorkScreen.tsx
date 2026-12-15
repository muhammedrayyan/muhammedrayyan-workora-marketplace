import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { errorMessage } from "@/api/errors";
import { loadFindWork } from "@/api/jobs";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, EmptyState, ErrorState, Screen, SkeletonCard, Text, TextField } from "@/ui";

import {
  activeFilterCount,
  DEFAULT_JOB_FILTERS,
  ENGAGEMENT_OPTIONS,
  EXPERIENCE_OPTIONS,
  filterAndSortJobs,
  JOB_CATEGORIES,
  SORT_OPTIONS,
  type JobFilters,
} from "../jobs";
import { FilterChip, JobCard } from "../ui";
import { useToggleSavedJob } from "../useSavedJobs";

const PAGE = 20;

// Filters survive leaving the tab and coming back (web keeps them in the URL).
let rememberedFilters: JobFilters = DEFAULT_JOB_FILTERS;

/** Find Work (web renderDiscovery) and, with savedOnly, the Saved jobs list. */
export function FindWorkScreen({ savedOnly = false, initialQuery }: { savedOnly?: boolean; initialQuery?: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors } = useTheme();
  const [filters, setFiltersState] = useState<JobFilters>(savedOnly ? DEFAULT_JOB_FILTERS : rememberedFilters);
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const [sheetOpen, setSheetOpen] = useState(false);
  const { toggle, pending } = useToggleSavedJob(userId);

  const query = useQuery({ queryKey: queryKeys.findWork(userId, savedOnly), queryFn: () => loadFindWork(userId, savedOnly), enabled: Boolean(userId) });
  const savedIds = useMemo(() => new Set(query.data?.savedIds ?? []), [query.data]);
  const visible = useMemo(
    () => filterAndSortJobs(query.data?.jobs, { ...filters, savedOnly: savedOnly || filters.savedOnly, savedIds }),
    [query.data, filters, savedIds, savedOnly],
  );

  const setFilters = (next: Partial<JobFilters>) => {
    setFiltersState((current) => {
      const merged = { ...current, ...next };
      if (!savedOnly) rememberedFilters = merged;
      return merged;
    });
    setVisibleCount(PAGE);
  };
  // A search started on Home arrives as ?q=… (web: /find-work?q=); apply it once per new value.
  const [appliedQuery, setAppliedQuery] = useState<string | undefined>(undefined);
  if (initialQuery !== undefined && initialQuery !== appliedQuery) {
    setAppliedQuery(initialQuery);
    setFilters({ query: initialQuery });
  }

  const filterCount = activeFilterCount(filters);
  const header = (
    <View style={{ gap: 12, paddingBottom: 12 }}>
      <TextField
        label={savedOnly ? "Search saved tasks" : "Search tasks"}
        placeholder="Search title, category, or description"
        value={filters.query}
        onChangeText={(text) => setFilters({ query: text })}
        returnKeyType="search"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        <FilterChip label="All categories" selected={filters.category === "all"} onPress={() => setFilters({ category: "all" })} />
        {JOB_CATEGORIES.map((category) => (
          <FilterChip key={category} label={category} selected={filters.category === category} onPress={() => setFilters({ category })} />
        ))}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <FilterChip icon="filter" label={filterCount ? `Filters · ${filterCount}` : "Filters"} selected={filterCount > 0} onPress={() => setSheetOpen(true)} />
        {!savedOnly ? <FilterChip icon="bookmark" label="Saved tasks" onPress={() => router.push("/freelancer/find-work/saved")} /> : null}
      </View>
      {query.data ? (
        <View style={{ gap: 2 }}>
          <Text variant="bodyStrong">{`${visible.length} matching task${visible.length === 1 ? "" : "s"}`}</Text>
          <Text variant="small" tone="muted">
            {savedOnly ? "Only your saved opportunities are shown." : "New opportunities appear here as soon as clients publish them."}
          </Text>
        </View>
      ) : null}
    </View>
  );

  let empty: React.ReactNode = null;
  if (query.isPending) empty = <View style={{ gap: 12 }}>{[0, 1, 2].map((key) => <SkeletonCard key={key} />)}</View>;
  else if (query.isError) empty = <ErrorState title="Tasks unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  else if (savedOnly)
    empty = (
      <EmptyState
        icon="bookmark"
        title="No saved tasks match"
        body="Save opportunities from Find work and they will stay organized here."
        actionTitle="Browse tasks"
        onAction={() => router.navigate("/freelancer/find-work")}
      />
    );
  else if (query.data?.jobs.length)
    empty = <EmptyState icon="search" title="No matching tasks" body="Try a broader keyword or fewer filters." />;
  else
    empty = (
      <EmptyState
        icon="work"
        title="No public tasks are available right now."
        body="New published opportunities will appear here. You can still review saved tasks or strengthen your profile."
      />
    );

  return (
    <Screen
      edges={["left", "right"]}
      scroll={false}
      padded={false}
      header={
        <TabStackHeader
          title={savedOnly ? "Tasks you saved" : "Find work"}
          kicker={savedOnly ? "Saved opportunities" : "Tasks"}
          onBack={savedOnly ? () => router.back() : undefined}
        />
      }
    >
      <FlatList
        data={visible.slice(0, visibleCount)}
        keyExtractor={(job) => job.id}
        ListHeaderComponent={header}
        ListEmptyComponent={<>{empty}</>}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (visibleCount < visible.length) setVisibleCount((count) => count + PAGE);
        }}
        refreshControl={
          <RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.accent} colors={[colors.accent]} />
        }
        renderItem={({ item }) => (
          <JobCard
            job={item}
            saved={savedIds.has(item.id)}
            saving={pending.has(item.id)}
            onToggleSave={() => toggle(item.id, !savedIds.has(item.id))}
            onPress={() => router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: item.slug } }, { withAnchor: true })}
          />
        )}
      />
      <FilterSheet
        visible={sheetOpen}
        filters={filters}
        showSaved={!savedOnly}
        onChange={setFilters}
        onClose={() => setSheetOpen(false)}
        onReset={() => setFilters({ engagement: "all", experience: "all", sort: "newest", savedOnly: false })}
      />
    </Screen>
  );
}

function FilterSheet({
  visible,
  filters,
  showSaved,
  onChange,
  onClose,
  onReset,
}: {
  visible: boolean;
  filters: JobFilters;
  showSaved: boolean;
  onChange: (next: Partial<JobFilters>) => void;
  onClose: () => void;
  onReset: () => void;
}) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const group = (label: string, options: [string, string][], value: string, key: "engagement" | "experience" | "sort") => (
    <View style={{ gap: 8 }}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map(([id, text]) => (
          <FilterChip key={id} label={text} selected={value === id} onPress={() => onChange({ [key]: id } as Partial<JobFilters>)} />
        ))}
      </View>
    </View>
  );
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel="Close filters" style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
      <View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          { backgroundColor: colors.bgElev, borderColor: colors.line, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingBottom: insets.bottom + 20 },
        ]}
      >
        <View style={[styles.handle, { backgroundColor: colors.lineStrong }]} />
        <Text variant="title" accessibilityRole="header">
          Filters
        </Text>
        {group("Engagement", ENGAGEMENT_OPTIONS, filters.engagement, "engagement")}
        {group("Experience", EXPERIENCE_OPTIONS, filters.experience, "experience")}
        {group("Sort", SORT_OPTIONS, filters.sort, "sort")}
        {showSaved ? (
          <View style={{ flexDirection: "row" }}>
            <FilterChip icon="bookmark" label="Saved only" selected={filters.savedOnly} onPress={() => onChange({ savedOnly: !filters.savedOnly })} />
          </View>
        ) : null}
        <View style={{ gap: 8, marginTop: 4 }}>
          <Button title="Show tasks" onPress={onClose} />
          <Button title="Clear filters" variant="ghost" onPress={onReset} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { paddingHorizontal: 20, paddingTop: 10, gap: 16, borderWidth: 1 },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 4 },
});
