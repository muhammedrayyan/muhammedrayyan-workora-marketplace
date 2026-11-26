import { useRouter } from "expo-router";
import { View } from "react-native";

import { useClientAccess } from "@/features/client/hooks";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useTheme } from "@/theme/ThemeProvider";
import { ListRow, Screen } from "@/ui";

/** Contracts, payments and company in one place (reached from Home). */
export default function ManageHub() {
  const router = useRouter();
  const access = useClientAccess();
  const { colors, radius } = useTheme();
  return (
    <Screen edges={["left", "right"]}>
      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <ListRow icon="contract" title="Contracts" subtitle="Milestones, approvals and releases" onPress={() => router.push(clientRoutes.contracts, ANCHOR)} />
        {access.data?.canViewPayments ? <ListRow icon="payments" title="Payments" subtitle="Escrow funding and payment history" onPress={() => router.push(clientRoutes.payments, ANCHOR)} /> : null}
        <ListRow icon="company" title="Company" subtitle="Company profile" onPress={() => router.push(clientRoutes.company, ANCHOR)} />
        <ListRow icon="talent" title="Team members" subtitle="Members and invitations" onPress={() => router.push(clientRoutes.team, ANCHOR)} />
      </View>
    </Screen>
  );
}
