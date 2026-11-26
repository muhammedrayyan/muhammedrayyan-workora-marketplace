import { useLocalSearchParams } from "expo-router";

import { ProposalDetailScreen } from "@/features/client/jobs/ProposalDetailScreen";

export default function Proposal() {
  const { id, action } = useLocalSearchParams<{ id: string; action?: string }>();
  return <ProposalDetailScreen proposalId={String(id)} action={action ?? null} />;
}
