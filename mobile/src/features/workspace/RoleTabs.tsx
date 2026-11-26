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
  /** false for a tab that is a folder with its own stack, which renders <TabStackHeader> itself. */
  headerShown?: boolean;
};

/**
 * Bottom tab navigator shared by the freelancer and client workspaces.
 * `hidden` lists route folders (nested stacks such as "contracts") that are
 * reached by navigation but have no tab button; they reset to their first
 * screen when left. Back follows history, so it returns to the previous tab.
 */
export function RoleTabs({ role, tabs, hidden = [] }: { role: WorkspaceRole; tabs: TabDefinition[]; hidden?: string[] }) {
  return (
    <WorkspaceProvider role={role}>
      <TabsNavigator tabs={tabs} hidden={hidden} />
    </WorkspaceProvider>
  );
}

/** The tab header (title, kicker, GoSparks + notifications) for screens of a stack inside a tab. */
export function TabStackHeader({ title, kicker, onBack }: { title: string; kicker?: string; onBack?: () => void }) {
  return <Header title={title} kicker={kicker} onBack={onBack} right={<HeaderActions />} />;
}

function TabsNavigator({ tabs, hidden }: { tabs: TabDefinition[]; hidden: string[] }) {
  const { colors, fonts } = useTheme();
  const { unread } = useWorkspace();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      backBehavior="history"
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
              headerShown: tab.headerShown !== false,
              header: () => <Header title={tab.title} kicker={tab.kicker} right={<HeaderActions />} />,
            }}
          />
        );
      })}
      {hidden.map((name) => (
        // No tab button, but still a linkable route (`href: null` would drop it from linking,
        // so router.push("/freelancer/contracts") would land on +not-found).
        <Tabs.Screen
          key={name}
          name={name}
          options={{ tabBarButton: () => null, tabBarItemStyle: { display: "none" }, headerShown: false, popToTopOnBlur: true }}
        />
      ))}
    </Tabs>
  );
}
