import { useLocalSearchParams } from "expo-router";

import { ContractDetailScreen } from "@/features/freelancer/screens/ContractDetailScreen";

export default function ContractDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ContractDetailScreen contractId={String(id ?? "")} />;
}
