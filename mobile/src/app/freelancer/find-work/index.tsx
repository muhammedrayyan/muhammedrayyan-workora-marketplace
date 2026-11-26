import { useLocalSearchParams } from "expo-router";

import { FindWorkScreen } from "@/features/freelancer/screens/FindWorkScreen";

export default function FindWork() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  return <FindWorkScreen initialQuery={typeof q === "string" ? q : undefined} />;
}
