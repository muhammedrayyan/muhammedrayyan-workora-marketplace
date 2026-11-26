import { useCallback, useState } from "react";

import { unregisterThisDevice } from "@/features/notifications/push";
import { useConfirm, useToast } from "@/ui";

import { useAuth } from "./AuthProvider";

/** Sign out with the website's wording; "global" asks for confirmation first. */
export function useSignOut() {
  const { signOut } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [signingOut, setSigningOut] = useState(false);

  const run = useCallback(
    async (scope: "local" | "global" = "local") => {
      if (scope === "local") {
        const ok = await confirm({
          title: "Sign out of GoWorkora?",
          message: "You can sign back in on this phone with an emailed code or your password.",
          confirmLabel: "Sign out",
        });
        if (!ok) return;
      } else if (scope === "global") {
        const ok = await confirm({
          title: "Sign out of all devices?",
          message: "You’ll be signed out of GoWorkora on every phone, tablet and browser, including this one.",
          confirmLabel: "Sign out everywhere",
          destructive: true,
        });
        if (!ok) return;
      }
      setSigningOut(true);
      // Stop pushes to this phone while the session can still call the RPC.
      await unregisterThisDevice();
      const result = await signOut(scope);
      setSigningOut(false);
      if (!result.ok) {
        toast.show(result.error.message, "error");
        return;
      }
      toast.show(scope === "global" ? "You have been signed out of all devices" : "You have been signed out");
    },
    [confirm, signOut, toast],
  );

  return { signOut: run, signingOut };
}
