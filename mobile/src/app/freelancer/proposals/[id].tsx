import { useLocalSearchParams } from "expo-router";

import { ProposalDetailScreen } from "@/features/freelancer/screens/ProposalDetailScreen";

export default function ProposalDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProposalDetailScreen proposalId={String(id ?? "")} />;
}
