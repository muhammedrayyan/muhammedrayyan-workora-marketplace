import { useLocalSearchParams } from "expo-router";

import { TransactionsScreen } from "@/features/freelancer/screens/EarningsScreen";

export default function Transactions() {
  const { view } = useLocalSearchParams<{ view?: string }>();
  return <TransactionsScreen initialView={typeof view === "string" ? view : "all"} />;
}
