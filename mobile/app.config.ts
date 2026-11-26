import type { ConfigContext, ExpoConfig } from "expo/config";

// Static app configuration. Supabase settings are read at bundle time from
// EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see
// .env.development and .env.production.example) by src/config/env.ts; they
// are mirrored into `extra` only so `npx expo config` shows what a build uses.

const WEBSITE_HOSTS = ["www.goworkora.com", "goworkora.com"];
const BACKGROUND = "#0e0e10"; // Nocturne --nx-bg (dark default)

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "GoWorkora",
  slug: "goworkora",
  owner: process.env.EXPO_OWNER || undefined,
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "goworkora",
  userInterfaceStyle: "automatic",
  backgroundColor: BACKGROUND,
  ios: {
    bundleIdentifier: "com.goworkora.app",
    supportsTablet: true,
    // Universal links: the website must serve /.well-known/apple-app-site-association
    // (see mobile/README.md, "Deep links").
    associatedDomains: WEBSITE_HOSTS.map((host) => `applinks:${host}`),
    config: { usesNonExemptEncryption: false },
    // Push notifications (expo-notifications adds the aps-environment entitlement).
    infoPlist: { UIBackgroundModes: ["remote-notification"] },
  },
  android: {
    package: "com.goworkora.app",
    adaptiveIcon: {
      backgroundColor: BACKGROUND,
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    // App links: the website must serve /.well-known/assetlinks.json with the
    // release signing certificate fingerprint (see mobile/README.md).
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: WEBSITE_HOSTS.map((host) => ({ scheme: "https", host, pathPrefix: "/app" })),
        category: ["BROWSABLE", "DEFAULT"],
      },
    ],
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-font",
    "expo-sharing",
    [
      "expo-notifications",
      {
        icon: "./assets/images/android-icon-monochrome.png",
        color: "#ffb000",
        defaultChannel: "default",
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "GoWorkora uses your photos so you can add a profile photo, company logo or message attachment.",
        cameraPermission: "GoWorkora uses the camera so you can take a profile photo or attach a picture to a message.",
        microphonePermission: false,
      },
    ],
    "@react-native-community/datetimepicker",
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 160,
        resizeMode: "contain",
        backgroundColor: BACKGROUND,
        dark: { image: "./assets/images/splash-icon.png", backgroundColor: BACKGROUND },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? null,
    websiteUrl: process.env.EXPO_PUBLIC_WEBSITE_URL ?? "https://www.goworkora.com",
  },
});
