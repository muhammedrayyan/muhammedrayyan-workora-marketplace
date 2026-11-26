import { useLocalSearchParams } from "expo-router";

import { ContractDetailScreen } from "@/features/client/contracts/ContractDetailScreen";

export default function Contract() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ContractDetailScreen key={id} contractId={String(id)} />;
}
