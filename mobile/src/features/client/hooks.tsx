import { useQuery } from "@tanstack/react-query";
import { Stack, useNavigation, useRouter, useSegments, type Href } from "expo-router";
import { useLayoutEffect } from "react";

import { companyKeys, loadClientCompanyAccess } from "@/api/company";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Header, type ChipTone } from "@/ui";

/** The member's company role and what it allows (web: loadClientCompanyAccess). */
export function useClientAccess() {
  const { userId } = useWorkspace();
  return useQuery({
    queryKey: companyKeys.access(userId),
    queryFn: () => loadClientCompanyAccess(userId),
    enabled: Boolean(userId),
    staleTime: 30_000,
  });
}

/**
 * Stack inside a client tab. The tab's own header shows on the tab's first
 * screen; deeper screens get a header with a Back button instead (and the tab
 * header is hidden so there is only one).
 */
export function ClientStack({ tab, fallback, rootTitle }: { tab: string; fallback: Href; rootTitle?: string }) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const segments = useSegments() as string[];
  const router = useRouter();
  const index = segments.indexOf(tab);
  const nested = index >= 0 && segments.length > index + 1;
  // A hidden route group (rootTitle) never shows the tab header: its stack header has Back.
  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: rootTitle ? false : !nested });
  }, [navigation, nested, rootTitle]);
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.bg },
        header: ({ options, navigation: stack }) => (
          <Header
            title={typeof options.title === "string" ? options.title : ""}
            onBack={() => (stack.canGoBack() ? stack.goBack() : router.navigate(fallback))}
          />
        ),
      }}
    >
      <Stack.Screen name="index" options={rootTitle ? { title: rootTitle } : { headerShown: false }} />
    </Stack>
  );
}

/** Chip colours for job, proposal, contract and milestone statuses. */
export function statusTone(status: string | null | undefined): ChipTone {
  switch (status) {
    case "published":
    case "active":
    case "accepted":
    case "approved":
    case "released":
    case "succeeded":
    case "funded":
    case "completed":
      return "success";
    case "draft":
    case "pending_funding":
    case "awaiting_funding":
    case "submitted":
    case "pending":
    case "processing":
      return "accent";
    case "paused":
    case "viewed":
    case "revision_requested":
    case "interview":
      return "warning";
    case "shortlisted":
    case "in_progress":
      return "info";
    case "closed":
    case "cancelled":
    case "rejected":
    case "withdrawn":
    case "disputed":
    case "failed":
    case "refunded":
      return "danger";
    default:
      return "neutral";
  }
}
