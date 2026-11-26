import type { Session, User } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { loadAccountProfile, type ProfileLoad } from "@/api/account";
import { queryKeys } from "@/api/queryKeys";
import type { AccountProfile } from "@/api/types";
import { decideGate, type GateDecision, type GateProfileState } from "@/features/gate/gate";
import { bindAuthRefreshToAppState, isConfigured, supabase } from "@/lib/supabase";

import { classifyAuthError, type AuthIssue } from "./flow";

type AuthContextValue = {
  authReady: boolean;
  session: Session | null;
  user: User | null;
  /** Loaded profile for a signed-in member (null until loaded / when missing). */
  profile: AccountProfile | null;
  gate: GateDecision;
  refreshProfile(): Promise<void>;
  /** "local" signs out this device; "global" signs out every device (web parity). */
  signOut(scope?: "local" | "global"): Promise<{ ok: true } | { ok: false; error: AuthIssue }>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function profileState(enabled: boolean, isPending: boolean, data: ProfileLoad | undefined, error: unknown): GateProfileState {
  if (!enabled) return { status: "idle" };
  if (error) return { status: "error", message: "We couldn’t load your account. Check your connection and try again." };
  if (isPending || !data) return { status: "loading" };
  switch (data.kind) {
    case "loaded":
      return { status: "loaded", profile: data.profile };
    case "missing":
      return { status: "missing" };
    case "untrusted":
      return { status: "untrusted" };
    case "error":
      return { status: "error", message: data.error.message };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [authReady, setAuthReady] = useState(!isConfigured);
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    if (!isConfigured) return;
    let active = true;
    const unbindRefresh = bindAuthRefreshToAppState();
    // Restore the stored session. getUser() asks the server, so a revoked
    // session (signed out everywhere, deleted account) is noticed at launch.
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        const { data: userData, error } = await supabase.auth.getUser();
        if (!active) return;
        if (error && /session|jwt|not found|invalid/i.test(error.message)) {
          await supabase.auth.signOut({ scope: "local" });
          setSession(null);
        } else {
          setSession(userData.user ? { ...data.session, user: userData.user } : data.session);
        }
      }
      if (active) setAuthReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      setSession(next);
      setAuthReady(true);
      if (event === "SIGNED_OUT") queryClient.clear();
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
      unbindRefresh();
    };
  }, [queryClient]);

  const user = session?.user ?? null;
  const userId = user?.id ?? "";
  const profileQuery = useQuery({
    queryKey: queryKeys.profile(userId),
    queryFn: () => loadAccountProfile(userId),
    enabled: Boolean(userId),
    staleTime: 15_000,
  });

  const gate = useMemo(
    () =>
      decideGate({
        configured: isConfigured,
        authReady,
        user,
        profile: profileState(Boolean(userId), profileQuery.isPending, profileQuery.data, profileQuery.error),
      }),
    [authReady, user, userId, profileQuery.isPending, profileQuery.data, profileQuery.error],
  );

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    await queryClient.invalidateQueries({ queryKey: queryKeys.profile(userId) });
  }, [queryClient, userId]);

  const signOut = useCallback<AuthContextValue["signOut"]>(async (scope = "local") => {
    const { error } = await supabase.auth.signOut({ scope });
    if (error) return { ok: false, error: classifyAuthError(error, "signout") };
    return { ok: true };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      authReady,
      session,
      user,
      profile: profileQuery.data?.kind === "loaded" ? profileQuery.data.profile : null,
      gate,
      refreshProfile,
      signOut,
    }),
    [authReady, session, user, profileQuery.data, gate, refreshProfile, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}
