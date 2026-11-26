import { useLocalSearchParams } from "expo-router";

import { ProposalsScreen } from "@/features/client/jobs/ProposalsScreen";

export default function JobProposals() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ProposalsScreen slug={String(slug)} />;
}
