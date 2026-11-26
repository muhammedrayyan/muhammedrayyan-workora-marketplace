import { Stack, useRouter } from "expo-router";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { Panel } from "@/features/settings/components";
import { SupportStatusChip } from "@/features/support/SupportStatusChip";
import { useSupportRequests } from "@/features/support/useSupportRequests";
import { openWebsite } from "@/lib/website";
import { Button, Card, EmptyState, ErrorState, ListRow, Screen, SkeletonCard, Text } from "@/ui";
import { formatDateTime } from "@/utils/format";
import { usePullRefresh } from "@/lib/usePullRefresh";

/** Help & support: the member's requests as conversations (web: supportPage). */
export default function SupportHome() {
  const router = useRouter();
  const requests = useSupportRequests();
  const rows = requests.data ?? [];
  const pull = usePullRefresh(requests.refetch);
  return (
    <Screen edges={["left", "right", "bottom"]} refreshing={pull.refreshing} onRefresh={pull.onRefresh}>
      <Stack.Screen options={{ title: "Account support" }} />
      <View style={{ gap: 8 }}>
        <Button title="New support request" icon="plus" onPress={() => router.push("/support/new")} />
        <Button
          title="Report a problem with the app"
          variant="outline"
          icon="warning"
          onPress={() => router.push({ pathname: "/support/new", params: { category: "technical", report: "1" } })}
        />
      </View>

      <Text variant="heading" accessibilityRole="header">
        Your requests
      </Text>
      {requests.isPending ? (
        <View style={{ gap: 12 }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : requests.isError && !requests.data ? (
        <ErrorState message={errorMessage(requests.error, "Existing support requests could not be loaded.")} onRetry={() => void requests.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon="help" title="No requests yet" body="No support requests have been submitted from this account." />
      ) : (
        <View style={{ gap: 12 }}>
          {rows.map((request) => (
            <Card
              key={request.id}
              onPress={() => router.push({ pathname: "/support/[id]", params: { id: request.id } })}
              accessibilityLabel={`${request.reference_code}, ${request.subject}`}
              tone={request.status === "waiting_for_user" ? "warning" : "panel"}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text variant="mono" tone="muted" style={{ flex: 1 }}>
                  {request.reference_code}
                </Text>
                <SupportStatusChip status={request.status} />
              </View>
              <Text variant="bodyStrong" numberOfLines={2}>
                {request.subject}
              </Text>
              <Text variant="small" tone="muted">
                Updated {formatDateTime(request.updated_at || request.created_at)} · {request.messages.length} message{request.messages.length === 1 ? "" : "s"}
              </Text>
            </Card>
          ))}
        </View>
      )}

      <Panel padded={false}>
        <ListRow icon="info" title="Help Centre" subtitle="Guides for clients and freelancers" onPress={() => void openWebsite("/help")} />
        <ListRow icon="shield" title="Trust and safety" onPress={() => void openWebsite("/trust-and-safety")} />
      </Panel>
    </Screen>
  );
}
