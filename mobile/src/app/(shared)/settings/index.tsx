import { Stack, useRouter } from "expo-router";

import { useAuth } from "@/features/auth/AuthProvider";
import { Panel } from "@/features/settings/components";
import { openWebsite } from "@/lib/website";
import { ListRow, Screen, type IconName } from "@/ui";

type Card = { title: string; description: string; icon: IconName; route?: string; website?: string };

/** Settings overview (web: settingsOverview in pages/account-pages.js). */
export default function SettingsHub() {
  const router = useRouter();
  const { profile } = useAuth();
  const role = profile?.role ?? "freelancer";
  const cards: Card[] = [
    { title: "Account", description: "Your name, timezone, country and profile visibility, plus deactivation requests.", icon: "person", route: "/settings/account" },
    {
      title: "Profile",
      description: role === "freelancer" ? "Your title, skills, rate, availability and portfolio." : "Your role, company details and hiring preferences.",
      icon: "edit",
      route: "/profile/edit",
    },
    { title: "Security", description: "Sign-in codes, signed-in devices and account protection.", icon: "lock", route: "/settings/security" },
    { title: "Notifications", description: "Choose which emails GoWorkora sends you.", icon: "notifications", route: "/settings/notifications" },
    role === "freelancer"
      ? { title: "Payouts", description: "Set up how released milestone payments reach your bank.", icon: "wallet", website: "/app/settings/payouts" }
      : {
          title: "Plan & billing",
          description: "Your plan (Free, Pro or Team), AI features and how milestone payments are taken. Opens on the website.",
          icon: "wallet",
          website: "/app/settings/billing",
        },
    {
      title: "Legal details",
      description:
        role === "freelancer"
          ? "Your legal name, business and tax details for written agreements you accept."
          : "Your legal entity, signatory and address for the agreements you send with offers.",
      icon: "contract",
      route: "/settings/legal",
    },
    { title: "Privacy", description: "Who can see your profile and how much of your location is shown.", icon: "eye", route: "/settings/privacy" },
    { title: "Support", description: "Ask the GoWorkora team for help and track your requests.", icon: "help", route: "/support" },
  ];
  return (
    <Screen edges={["left", "right", "bottom"]}>
      <Stack.Screen options={{ title: "Settings" }} />
      <Panel padded={false}>
        {cards.map((card) => (
          <ListRow
            key={card.title}
            icon={card.icon}
            title={card.title}
            subtitle={card.description}
            onPress={() => (card.route ? router.push(card.route as never) : void openWebsite(card.website))}
          />
        ))}
      </Panel>
    </Screen>
  );
}
