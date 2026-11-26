import { createContext, useContext, useMemo, type ReactNode } from "react";

import type { AccountProfile, UnreadCounts } from "@/api/types";
import { useAuth } from "@/features/auth/AuthProvider";

import { useGoSparks } from "./useGoSparks";
import { useUnreadCounts } from "./useUnreadCounts";

export type WorkspaceRole = "client" | "freelancer";

type WorkspaceValue = {
  role: WorkspaceRole;
  userId: string;
  profile: AccountProfile | null;
  unread: UnreadCounts;
  /** Freelancers only; null while loading or unavailable. */
  goSparks: number | null;
};

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

/**
 * Mounted once by each role's tab layout. Owns the single realtime channel for
 * unread badges and the GoSparks balance, so screens read them from context
 * instead of opening their own subscriptions.
 */
export function WorkspaceProvider({ role, children }: { role: WorkspaceRole; children: ReactNode }) {
  const { user, profile } = useAuth();
  const userId = user?.id ?? null;
  const unread = useUnreadCounts(userId);
  const { balance } = useGoSparks(userId, role === "freelancer");
  const value = useMemo<WorkspaceValue>(
    () => ({ role, userId: userId ?? "", profile, unread, goSparks: role === "freelancer" ? balance : null }),
    [role, userId, profile, unread, balance],
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside a role tab layout (<WorkspaceProvider>)");
  return value;
}
