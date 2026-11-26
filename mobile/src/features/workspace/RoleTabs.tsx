import { Tabs } from "expo-router/tabs";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { badgeDescription } from "@/api/notifications";
import { useTheme } from "@/theme/ThemeProvider";
import { Header, Icon, type IconName } from "@/ui";

import { HeaderActions } from "./HeaderActions";
import { WorkspaceProvider, useWorkspace, type WorkspaceRole } from "./WorkspaceProvider";

export type TabDefinition = {
  /** Route file name inside src/app/<role>/ */
  name: string;
  title: string;
  /** Header kicker, e.g. "Freelancer workspace". */
  kicker?: string;
  icon: IconName;
  /** Shows the unread messages badge. */
  messages?: boolean;
};

/** Bottom tab navigator shared by the freelancer and client workspaces. */
export function RoleTabs({ role, tabs }: { role: WorkspaceRole; tabs: TabDefinition[] }) {
  return (
    <WorkspaceProvider role={role}>
      <TabsNavigator tabs={tabs} />
    </WorkspaceProvider>
  );
}

function TabsNavigator({ tabs }: { tabs: TabDefinition[] }) {
  const { colors, fonts } = useTheme();
  const { unread } = useWorkspace();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.text3,
        tabBarStyle: {
          backgroundColor: colors.bgElev,
          borderTopColor: colors.line,
          height: 58 + insets.bottom,
          paddingTop: 6,
          paddingBottom: Platform.OS === "ios" ? insets.bottom : Math.max(insets.bottom, 8),
        },
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 11 },
        tabBarBadgeStyle: { backgroundColor: colors.accent, color: colors.accentInk, fontFamily: fonts.semibold, fontSize: 10 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      {tabs.map((tab) => {
        const badge = tab.messages && unread.messages ? unread.messages : undefined;
        return (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              title: tab.title,
              tabBarIcon: ({ color }) => <Icon name={tab.icon} size={22} color={color} />,
              tabBarBadge: badge ? (badge > 99 ? "99+" : badge) : undefined,
              tabBarAccessibilityLabel: badge ? `${tab.title}, ${badgeDescription("messages", badge)}` : tab.title,
              header: () => <Header title={tab.title} kicker={tab.kicker} right={<HeaderActions />} />,
            }}
          />
        );
      })}
    </Tabs>
  );
}
