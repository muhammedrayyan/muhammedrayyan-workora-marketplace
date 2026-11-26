import { useLocalSearchParams } from "expo-router";

import { TalentProfileScreen } from "@/features/client/talent/TalentProfileScreen";

export default function TalentProfile() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <TalentProfileScreen key={slug} slug={String(slug)} />;
}
