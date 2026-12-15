// What a client whose plan doesn't include AI is told (no imports, so the
// web tests can load it). Used through _shared/ai-entitlements.ts.
type Entitlement = { allowed: boolean; plan: string; source: string };

/** What a locked client is told, by reason. */
export function lockedMessage(entitlement: Pick<Entitlement, "source"> | null, feature = "AI features") {
  switch (entitlement?.source) {
    case "admin_off": return `${feature} are turned off for your account. Contact GoWorkora support if you think this is a mistake.`;
    case "team_full": return `${feature} are part of your team's plan, but all of its seats are in use. Ask your team's billing admin to free a seat.`;
    case "unavailable": return `${feature} aren't available right now. You can carry on by hand in the meantime.`;
    default: return `${feature} are part of GoWorkora Pro. Your free trial has ended — upgrade to keep using them, or carry on by hand on the Free plan.`;
  }
}

/** The small object responses carry so the web app can show "Upgrade to Pro". */
export function upgradeHint(entitlement: Pick<Entitlement, "allowed" | "plan" | "source"> | null) {
  return entitlement && !entitlement.allowed ? { upgrade: { plan: entitlement.plan, source: entitlement.source, href: "/app/settings/billing" } } : {};
}
