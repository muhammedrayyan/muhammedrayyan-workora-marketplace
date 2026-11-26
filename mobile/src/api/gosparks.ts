import { supabase } from "@/lib/supabase";

import { unwrap } from "./errors";
import type { GoSparkWallet } from "./types";

/** get_gospark_wallet() — the freelancer's GoSparks balance (same RPC as the web top bar). */
export async function getGoSparkWallet(): Promise<GoSparkWallet> {
  const data = unwrap(
    await supabase.rpc("get_gospark_wallet"),
    "Your GoSpark balance is temporarily unavailable. Please try again in a few minutes.",
  ) as Partial<GoSparkWallet> | null;
  return { ...(data ?? {}), balance: Number(data?.balance ?? 0) };
}
