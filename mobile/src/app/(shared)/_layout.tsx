import { Stack, useRouter } from "expo-router";

import { useAuth } from "@/features/auth/AuthProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Header } from "@/ui";

/**
 * Screens both roles open on top of their tab bar: conversations,
 * notifications, profile, settings and support. The root gate only lets a
 * member who may use their workspace stay here (SHARED_SEGMENT in gate.ts).
 * Each screen sets its title with <Stack.Screen options={{ title }} />.
 */
export default function SharedLayout() {
  const { colors } = useTheme();
  const router = useRouter();
  const { profile } = useAuth();
  const home = profile?.role === "client" ? "/client" : "/freelancer";
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.bg },
        animation: "slide_from_right",
        header: ({ options }) => (
          <Header
            title={typeof options.title === "string" ? options.title : ""}
            right={options.headerRight ? options.headerRight({ canGoBack: true }) : undefined}
            // Opened from a notification or link with nothing underneath: go to the role's home.
            onBack={() => (router.canGoBack() ? router.back() : router.replace(home))}
          />
        ),
      }}
    />
  );
}
