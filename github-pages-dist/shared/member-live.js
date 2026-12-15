// Live updates for member pages (F-8).
//
// The unread-badge module already receives the member's new notifications in
// realtime and re-broadcasts each one (NOTIFICATION_RECEIVED_EVENT). When one
// of them announces an admin decision, the page that shows that state is
// refreshed: profile review (dashboard banner, sidebar badge), company
// verification, support replies and account requests. Marketplace activity
// (proposals, interviews, offers, invitations, contracts and milestones)
// refreshes the job, proposal, invitation and contract pages the same way. Anything the member is
// typing is never thrown away: if a field on the page has unsaved edits, a
// small "New activity" notice offers the refresh instead. Pages are never
// refreshed under the member automatically; the notice always asks.

import { NOTIFICATION_RECEIVED_EVENT } from "./unread-badges.js?v=member-live-20261126b";

// main.js refreshes the top-bar Sparks balance on this event.
export const GOSPARKS_CHANGED_EVENT = "goworkora:gosparks-changed";

const DEBOUNCE_MS = 600;
const touched = new Set();
let started = false;

/** Which part of the member's account a notification type changes. */
export function memberUpdateScope(type) {
  const value = String(type || "");
  if (value.startsWith("profile_approval_")) return "profile";
  if (value.startsWith("company_verification_") || value.startsWith("company_")) return "company";
  if (value.startsWith("support_request_")) return "support";
  if (value.startsWith("account_request_")) return "account";
  // Marketplace activity from the other side of a hire.
  if (value.startsWith("proposal_") || value === "new_invitation" || value.startsWith("invitation_")) return "hiring";
  if (value.startsWith("contract_") || value.startsWith("milestone_") || value === "review_submitted" || value === "dispute_update") return "contracts";
  // Admin credits and reversals (credit_added, credit_adjusted) and purchases.
  if (!value.startsWith("admin_") && (value.startsWith("credit_") || value.includes("gospark"))) return "gosparks";
  return null;
}

/** Whether the page at `path` shows state from one of `scopes`. */
export function memberRouteAffected(path, scopes) {
  const route = String(path || "").split("?")[0].replace(/\/+$/, "") || "/";
  const has = (scope) => scopes.has(scope);
  if (has("profile") && (/^\/app\/(client|freelancer|onboarding)$/.test(route) || route.startsWith("/app/profile"))) return true;
  if (has("company") && (route.startsWith("/app/company") || route === "/app/client")) return true;
  if (has("support") && route === "/app/support") return true;
  if (has("account") && (route.startsWith("/app/settings") || route === "/app/restricted")) return true;
  if (has("gosparks") && route === "/app/sparks") return true;
  const dashboard = /^\/app\/(client|freelancer)$/.test(route);
  if (has("hiring") && (dashboard || route === "/app/invitations" || route.startsWith("/app/proposals")
    || (route.startsWith("/app/jobs") && !/\/(new|edit)$/.test(route)))) return true;
  if (has("contracts") && (dashboard || route.startsWith("/app/contracts"))) return true;
  return false;
}

function fieldChanged(element) {
  if (!element.isConnected || element.disabled) return false;
  if (element.type === "checkbox" || element.type === "radio") return element.checked !== element.defaultChecked;
  if (element.tagName === "SELECT") return [...element.options].some((option) => option.selected !== option.defaultSelected);
  if (element.type === "file") return Boolean(element.files?.length);
  return element.value !== element.defaultValue;
}

/** True when the member has typed something on this page that is not saved. */
export function memberFormIsDirty() {
  for (const element of [...touched]) {
    if (!element.isConnected) { touched.delete(element); continue; }
    if (element.type === "search" || element.closest?.("[data-live-ignore]")) continue;
    if (fieldChanged(element)) return true;
  }
  return false;
}

/** A small notice that the page has news, with a button to refresh it. */
export function showMemberUpdatedNotice(onRefresh, message = "This page has an update. Save or finish what you are typing, then refresh to see it.") {
  let notice = document.querySelector("#member-live-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "member-live-notice";
    notice.className = "member-live-notice";
    notice.setAttribute("role", "status");
    document.body.append(notice);
  }
  notice.innerHTML = '<span><strong>New activity</strong> <span data-message></span></span><button type="button" data-refresh>Refresh</button><button type="button" data-dismiss aria-label="Dismiss">×</button>';
  notice.querySelector("[data-message]").textContent = message;
  notice.querySelector("[data-refresh]").onclick = () => { notice.remove(); void onRefresh(); };
  notice.querySelector("[data-dismiss]").onclick = () => notice.remove();
}

export function clearMemberUpdatedNotice() {
  document.querySelector("#member-live-notice")?.remove();
}

/**
 * Start once. `onUpdate(scopes)` reloads whatever those scopes affect; it is
 * called at most once per burst of notifications.
 */
export function startMemberLive({ onUpdate }) {
  if (started) return;
  started = true;
  document.addEventListener("input", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) touched.add(target);
  }, true);
  document.addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) touched.add(target);
  }, true);
  let pending = new Set();
  let timer = null;
  window.addEventListener(NOTIFICATION_RECEIVED_EVENT, (event) => {
    const scope = memberUpdateScope(event.detail?.notification_type);
    if (!scope) return;
    // The balance in the top bar refreshes at once; it holds no member input.
    if (scope === "gosparks") window.dispatchEvent(new CustomEvent(GOSPARKS_CHANGED_EVENT));
    pending.add(scope);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const scopes = pending;
      pending = new Set();
      void onUpdate(scopes);
    }, DEBOUNCE_MS);
  });
}
