import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthProvider, useAuth } from "@/features/auth/AuthProvider";
import { gatePath, needsRedirect } from "@/features/gate/gate";
import { MemberServices } from "@/features/member/MemberServices";
import { bindQueryFocusToAppState, queryClient } from "@/lib/queryClient";
import { fontAssets } from "@/theme/fonts";
import { ThemeProvider, useTheme } from "@/theme/ThemeProvider";
import { Button, ConfirmProvider, ErrorState, LoadingState, Screen, Text, ToastProvider } from "@/ui";

export { ErrorBoundary } from "expo-router";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);

  useEffect(() => bindQueryFocusToAppState(), []);

  // Fonts are bundled; if one somehow fails, fall back to system fonts rather than a blank app.
  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ToastProvider>
              <ConfirmProvider>
                <RootNavigator />
              </ConfirmProvider>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/**
 * Applies the post-sign-in gate (src/features/gate/gate.ts): whatever route is
 * open, the member is moved to the one screen their account state allows.
 */
function RootNavigator() {
  const { gate, user, refreshProfile, signOut } = useAuth();
  const { colors, scheme } = useTheme();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.bg);
  }, [colors.bg]);

  useEffect(() => {
    if (gate.screen !== "booting") void SplashScreen.hideAsync();
  }, [gate.screen]);

  const target = gatePath(gate);
  const redirect = needsRedirect(gate, segments);
  useEffect(() => {
    if (redirect && target) router.replace(target as never);
  }, [redirect, target, router]);

  let overlay: React.ReactNode = null;
  if (gate.screen === "booting") overlay = <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  else if (gate.screen === "loading")
    overlay = (
      <Screen scroll={false} contentStyle={{ justifyContent: "center" }}>
        <LoadingState label="Checking your verified profile and account role…" />
      </Screen>
    );
  else if (gate.screen === "load_error")
    overlay = (
      <Screen scroll={false} contentStyle={{ justifyContent: "center" }}>
        <ErrorState title="We couldn’t open your account" message={gate.message} onRetry={() => void refreshProfile()} />
        <Button title="Sign out" variant="ghost" onPress={() => void signOut()} />
      </Screen>
    );
  else if (gate.screen === "not_configured")
    overlay = (
      <Screen scroll={false} contentStyle={{ justifyContent: "center", gap: 12 }}>
        <Text variant="title">This build is missing its server settings</Text>
        <Text tone="secondary">
          Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see mobile/README.md) and rebuild the app.
        </Text>
      </Screen>
    );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {gate.screen === "workspace" && user ? <MemberServices key={user.id} userId={user.id} /> : null}
      {overlay ?? (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "fade" }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="role-choice" />
          <Stack.Screen name="restricted" />
          <Stack.Screen name="admin-notice" />
          <Stack.Screen name="finish-profile" />
          {/* Singular: a role route opened from a shared screen reuses the mounted workspace instead of stacking a second one. */}
          <Stack.Screen name="freelancer" dangerouslySingular />
          <Stack.Screen name="client" dangerouslySingular />
          <Stack.Screen name="(shared)" options={{ animation: "slide_from_right" }} />
        </Stack>
      )}
    </View>
  );
}
