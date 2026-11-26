import { useLocalSearchParams } from "expo-router";

import { JobDetailScreen } from "@/features/freelancer/screens/JobDetailScreen";

export default function JobDetail() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <JobDetailScreen slug={String(slug ?? "")} />;
}
