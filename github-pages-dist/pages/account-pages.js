import { sparksText } from "../shared/notification-text.js?v=fl-pages-20261129";
import { renderFreelancerWorkspacePage } from "../features/freelancer/workspace.js?v=fl-pages-20261129";
import { renderClientWorkspacePage } from "../features/client/workspace.js?v=fl-pages-20261129";
import { safeStripeNavigationUrl } from "../shared/security.js?v=fl-pages-20261129";
import { BILLING_PATH, checkoutPayload, functionError, hasActiveSubscription, planCardsMarkup, planName, planSectionMarkup } from "../shared/plans.js?v=fl-pages-20261129";
import { confirmDialog } from "../shared/confirm-dialog.js?v=fl-pages-20261129";
import { serverMessage } from "../shared/server-text.js?v=fl-pages-20261129";
import { profileStrength } from "../features/profile/onboarding.js?v=0a7987e9733e";
import { profileReviewState } from "../shared/profile-review.js?v=fl-pages-20261129";
import { loadPaymentMode } from "../shared/payment-mode.js";
import { createThemeToggle } from "../shared/theme.js";
import { createWeatherToggle } from "../shared/weather-pref.js?v=sky-20261208b";
import { createMotionToggle } from "../shared/motion-pref.js?v=motion-20261209";
import { countryName, countryOptions, timezoneOptions } from "../shared/regions.js?v=profile-fixes-20261126";
import { PASSWORD_MIN_LENGTH, requestReauthenticationCode, setAccountPassword } from "../features/auth/flow.js?v=password-signin-20261125";
import { attachmentDisplayName, safeSupportFileName, supportRequestsMarkup } from "./support-requests.js?v=member-live-20261126b";
import { isViewingAs } from "../features/admin-view-as/session.js?v=admin-access-20261122";
import { renderContractSettingsPage, renderFreelancerLegalPage } from "../features/contracts/agreement-settings.js?v=fl-pages-20261129";
import { renderBriefingPage } from "../features/briefing/experience.js?v=fl-pages-20261129";
import { showToast, swapView } from '../shared/view-swap.js?v=calm-20261209';

const DEFAULT_NOTIFICATION_PREFERENCES = {
  email_enabled: true,
  email_new_jobs: false,
  email_invitations: true,
  email_proposals: true,
  email_messages: true,
  email_contracts: true,
  email_milestones: true,
  email_payments: true,
  email_reviews: true,
  email_disputes: true,
  email_briefing: true,
  email_product_announcements: false,
  email_managed_services: true,
};

const SUPPORT_ATTACHMENT_TYPES = new Map([
  ["pdf", "application/pdf"],
  ["txt", "text/plain"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

const ACCOUNT_STATUS_LABELS = { pending: "Pending verification", active: "Active", suspended: "Suspended", deactivated: "Deactivated" };
const VISIBILITY_LABELS = { public: "Public", marketplace: "Marketplace members", private: "Private" };
const AVAILABILITY_LABELS = { available: "Available now", limited: "Limited availability", unavailable: "Not available" };
const COMPANY_SIZE_LABELS = [["solo", "Just me"], ["2-10", "2–10 people"], ["11-50", "11–50 people"], ["51-200", "51–200 people"], ["201-500", "201–500 people"], ["501-1000", "501–1,000 people"], ["1001+", "More than 1,000 people"]];
const COMPANY_VERIFICATION_LABELS = { unverified: "Not verified yet", pending: "Verification in review", verified: "Verified", rejected: "Verification declined" };
const COMPANY_ROLE_LABELS = { owner: "Owner", admin: "Company administrator", hiring_manager: "Hiring manager", recruiter: "Recruiter", viewer: "Viewer", billing: "Billing", member: "Member" };
const MEMBER_STATUS_LABELS = { active: "Active", suspended: "Suspended", removed: "Removed" };
const INVITATION_STATUS_LABELS = { pending: "Waiting for a reply", accepted: "Accepted", declined: "Declined", revoked: "Cancelled", expired: "Expired" };
// Client and freelancer dashboards count the same contract statuses.
const CONTRACTS_IN_PROGRESS = ["pending_funding", "active", "paused", "disputed"];
const CONTRACTS_IN_PROGRESS_HINT = "Active, awaiting funding, paused or in dispute";

function initials(name, fallback = "GW") {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return fallback;
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

function shortDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

const COMPANY_LOGO_TYPES = new Map([
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function friendlyError(error, fallback) {
  const message = String(error?.message || "").toLowerCase();
  if (message.includes("recent authentication")) return "Confirm it’s you to submit this request.";
  if (message.includes("active contract")) return "Active contract obligations must be resolved before this request can be completed.";
  if (message.includes("row-level security") || message.includes("permission")) return "Your account is not permitted to perform that action.";
  if (message.includes("network") || message.includes("fetch")) return "Check your connection and try again.";
  return fallback;
}

/**
 * Money from several currencies without mixing symbols: USD as "$1,234.00",
 * anything else labelled with its code ("AUD 1,350.00"). rows: [{ currency, [field]: minor }].
 */
export function moneyByCurrency(rows, field) {
  const totals = new Map();
  for (const row of rows || []) {
    const currency = String(row?.currency || "USD").toUpperCase();
    totals.set(currency, (totals.get(currency) || 0) + Number(row?.[field] || 0));
  }
  if (!totals.size) return "";
  const usd = totals.get("USD");
  const parts = [];
  if (usd !== undefined || [...totals.values()].every((value) => !value)) {
    parts.push(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((usd || 0) / 100));
  }
  for (const [currency, minor] of totals) {
    if (currency === "USD" || !minor) continue;
    let formatted;
    try { formatted = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "code" }).format(minor / 100); }
    catch { formatted = `${currency} ${(minor / 100).toFixed(2)}`; }
    parts.push(parts.length ? `+ ${formatted}` : formatted);
  }
  return parts.join(" ");
}

/**
 * First-run checklist for a freelancer: finish the profile, get it approved,
 * connect payouts. Returns null once all three are done.
 */
export function freelancerSetupSteps({ percent = 0, next = null, onboardingCompleted = false, reviewStatus = "unknown", payoutReady = false } = {}) {
  const profileDone = Boolean(onboardingCompleted) && !["draft", "changes_requested"].includes(reviewStatus);
  const approved = reviewStatus === "approved";
  if (profileDone && approved && payoutReady) return null;
  // An unreadable review status gives no reliable checklist.
  if (reviewStatus === "unknown" || reviewStatus === "rejected") return null;
  const steps = [
    {
      label: reviewStatus === "changes_requested" ? "Make the requested changes" : "Finish your profile",
      done: profileDone,
      body: profileDone ? `Submitted · profile strength ${percent}%` : next ? `Next: ${next}` : "Complete each step and submit it for review.",
      href: "/app/profile/edit",
      action: reviewStatus === "changes_requested" ? "Update profile" : "Continue profile",
    },
    {
      label: "Get approved",
      done: approved,
      body: approved ? "Approved — you can send proposals." : "Our team reviews new profiles, usually within 2 working days. We email you when it’s done.",
      href: "/app/profile",
      action: "View profile",
    },
    {
      label: "Set up payouts",
      done: Boolean(payoutReady),
      body: payoutReady ? "Released payments reach your bank." : "Connect your bank through Stripe so released milestone payments can reach you.",
      href: "/app/settings/payouts",
      action: "Set up payouts",
    },
  ];
  const current = steps.findIndex((step) => !step.done);
  // Approval is the team's job: while waiting, the next thing the freelancer can do is payouts.
  const actionable = current === 1 && profileDone && !approved ? (payoutReady ? -1 : 2) : current;
  return steps.map((step, index) => ({ ...step, state: step.done ? "done" : index === current ? "current" : "todo", primary: index === actionable }));
}

function freelancerSetupMarkup(steps) {
  if (!steps) return "";
  const doneCount = steps.filter((step) => step.done).length;
  return `<section class="freelancer-setup" aria-labelledby="freelancer-setup-title">
      <header><span>Getting started · ${doneCount} of ${steps.length} done</span><h2 id="freelancer-setup-title">Three steps before you can get paid</h2></header>
      <ol>${steps.map((step, index) => `<li data-state="${step.state}">
        <b aria-hidden="true">${step.done ? "✓" : index + 1}</b>
        <div><strong>${escapeHtml(step.label)}<span class="sr-only">${step.done ? " (done)" : step.state === "current" ? " (current step)" : ""}</span></strong><p>${escapeHtml(step.body)}</p></div>
        ${step.done ? "" : `<a class="${step.primary ? "primary" : ""}" href="${step.href}" data-account-route="${step.href}">${escapeHtml(step.action)}</a>`}
      </li>`).join("")}</ol>
    </section>`;
}

function roleDashboard(role) {
  if (role === "admin") return "/app/admin";
  return role === "freelancer" ? "/app/freelancer" : "/app/client";
}

// Settings pages say what they are for and lead back to the settings list.
const PAGE_LEADS = {
  "/app/settings": "Everything about your account in one place. Pick an area to change it.",
  "/app/settings/account": "Your name, timezone, country and who can see your profile.",
  "/app/settings/security": "How you sign in, and the devices that are signed in to your account.",
  "/app/settings/notifications": "Choose which emails GoWorkora sends you. Security emails are always sent.",
  "/app/settings/privacy": "Control who can find your profile and how much of your location is shown.",
  "/app/settings/contracts": "Your legal details and the written agreements you can attach to offers.",
  "/app/settings/legal": "Used to fill in written agreements. Never shown on your public profile.",
  "/app/company": "How your company appears to freelancers, and your hiring preferences.",
  "/app/company/members": "Invite colleagues and choose what each person can do.",
  "/app/support": "Ask the GoWorkora team for help and follow your requests here.",
};
const PAGE_PARENTS = [
  [/^\/app\/settings\/.+/, "Settings", "/app/settings"],
  [/^\/app\/company\/members$/, "Company profile", "/app/company"],
];

/** "← Settings" style link back to the parent page, or "" for top-level pages. */
export function accountBreadcrumb(path) {
  const parent = PAGE_PARENTS.find(([pattern]) => pattern.test(String(path || "")));
  if (!parent) return "";
  const [, label, href] = parent;
  return `<nav class="pages-account-breadcrumb" aria-label="Breadcrumb"><a href="${href}" data-account-route="${href}"><span aria-hidden="true">←</span> ${escapeHtml(label)}</a></nav>`;
}

const VISIBILITY_HINT = "Public: anyone with the link. Marketplace members: signed-in GoWorkora members only. Private: hidden from search; only people you already work with can see it.";
function visibilityField(current) {
  const options = Object.entries(VISIBILITY_LABELS).map(([value, label]) => `<option value="${value}" ${current === value ? "selected" : ""}>${label}</option>`).join("");
  return `<label>Profile visibility<select name="profile_visibility" aria-describedby="profile-visibility-hint">${options}</select><small class="pages-account-hint" id="profile-visibility-hint">${VISIBILITY_HINT}</small></label>`;
}

function shell(title, eyebrow, body, { role, path }) {
  const items = role === "client"
    ? [
        ["Dashboard", "/app/client"],
        ["Tasks", "/app/jobs"],
        ["Talent", "/find-talent"],
        ["Proposals", "/app/proposals"],
        ["Contracts", "/app/contracts"],
        ["Messages", "/app/messages"],
        ["Company", "/app/company"],
        ["Settings", "/app/settings"],
        ["Support", "/app/support"],
      ]
    : [
        ["Dashboard", roleDashboard(role)],
        ["Profile", "/app/profile"],
        ["Settings", "/app/settings"],
        ["Support", "/app/support"],
      ];
  return `
    <div class="pages-account${role === "freelancer" ? " pages-account--freelancer" : role === "client" ? " pages-account--client" : ""}">
      <div class="pages-account-container">
        ${role === "freelancer" || role === "client" ? "" : `<nav class="pages-account-nav" aria-label="Account pages">
          ${items.map(([label, href]) => `<a href="${href}" data-account-route="${href}" class="${path === href ? "active" : ""}">${label}</a>`).join("")}
        </nav>`}
        ${accountBreadcrumb(path)}
        <header class="pages-account-heading">
          <span>${escapeHtml(eyebrow)}</span>
          <h1>${escapeHtml(title)}</h1>
          ${PAGE_LEADS[path] ? `<p class="pages-account-lead">${escapeHtml(PAGE_LEADS[path])}</p>` : ""}
        </header>
        <div id="pages-account-status" aria-live="polite"></div>
        ${body}
      </div>
    </div>`;
}

function appearancePanel() {
  return `<section class="pages-account-panel workspace-appearance" aria-labelledby="workspace-appearance-title">
      <div><span>Appearance</span><h2 id="workspace-appearance-title">Theme</h2><p>Dark is the default. Light mode suits bright rooms and long reading sessions. The choice is saved on this browser.</p></div>
      <div data-appearance-toggle></div>
    </section>
    <section class="pages-account-panel workspace-appearance" aria-labelledby="workspace-weather-title">
      <div><span>Appearance</span><h2 id="workspace-weather-title">Weather</h2><p>Today's weather where you're based, on your home page and in the sky. Off keeps the time-of-day sky without it. The choice is saved on this browser.</p></div>
      <div data-appearance-weather></div>
    </section>
    <section class="pages-account-panel workspace-appearance" aria-labelledby="workspace-motion-title">
      <div><span>Appearance</span><h2 id="workspace-motion-title">Background animation</h2><p>Each page has its own gentle animation behind it, and your home page has the moving sky. Off gives plain backgrounds and a still sky. The choice is saved on this browser for your account.</p></div>
      <div data-appearance-motion></div>
    </section>`;
}

function mountAppearanceToggle(root) {
  const slot = root.querySelector("[data-appearance-toggle]");
  if (slot && !slot.childElementCount) slot.append(createThemeToggle());
  const weather = root.querySelector("[data-appearance-weather]");
  if (weather && !weather.childElementCount) weather.append(createWeatherToggle());
  const motion = root.querySelector("[data-appearance-motion]");
  if (motion && !motion.childElementCount) motion.append(createMotionToggle());
}

function status(root, message, kind = "info") {
  const target = root.querySelector("#pages-account-status");
  if (!target) return;
  target.innerHTML = message ? `<div class="pages-account-status ${kind}" role="${kind === "error" ? "alert" : "status"}">${escapeHtml(message)}</div>` : "";
  // The message sits above the form; after saving lower down, show it as a
  // toast instead of moving the page.
  if (message && kind !== "info" && typeof target.getBoundingClientRect === "function") {
    const box = target.getBoundingClientRect();
    if (box.top < 0 || box.bottom > (globalThis.innerHeight || 0)) showToast(message, kind);
  }
}

function bindRoutes(root, onNavigate) {
  root.querySelectorAll("[data-account-route]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      onNavigate(link.dataset.accountRoute);
    });
  });
}

function countValue(response) {
  return response.error ? "Unavailable" : Number(response.count || 0).toLocaleString();
}

async function dashboardPage(context) {
  if (context.role === "client") return renderClientWorkspacePage(context, shell, bindRoutes);
  const { root, supabase, user, role, path, onNavigate } = context;
  const client = role === "client";
  const withDefaultApplicationCost = (response) => ({
    ...response,
    data: (response.data || []).map((job) => ({ ...job, application_credit_cost: Number(job.application_credit_cost ?? 4) })),
  });
  const loadPublicJobs = async () => {
    const fields = "id,title,slug,description,category,engagement_type,experience_level,estimated_duration,weekly_hours,location_type,currency,budget_min_minor,budget_max_minor,hourly_min_minor,hourly_max_minor,show_engagement,show_budget,published_at,application_deadline";
    let response = await supabase.from("jobs").select(`${fields},application_credit_cost`, { count: "exact" }).eq("status", "published").eq("visibility", "public").eq("moderation_status", "visible").order("published_at", { ascending: false }).limit(12);
    if (response.error && /application_credit_cost/i.test(response.error.message || "")) {
      response = await supabase.from("jobs").select(fields, { count: "exact" }).eq("status", "published").eq("visibility", "public").eq("moderation_status", "visible").order("published_at", { ascending: false }).limit(12);
    }
    return response.error ? response : withDefaultApplicationCost(response);
  };
  const loadRecommendedJobs = async () => {
    const response = await supabase.rpc("get_freelancer_job_feed", { p_limit: 12 });
    if (!response.error) return withDefaultApplicationCost(response);
    if (/get_freelancer_job_feed|schema cache|PGRST202/i.test(response.error.message || "")) return loadPublicJobs();
    return response;
  };
  const loadRelatedJobs = async (jobIds) => {
    if (!jobIds.length) return { data: [], error: null };
    const fields = "id,title,slug,status,description,category,engagement_type,experience_level,estimated_duration,weekly_hours,location_type,currency,budget_min_minor,budget_max_minor,hourly_min_minor,hourly_max_minor,show_engagement,show_budget,published_at";
    let response = await supabase.from("jobs").select(`${fields},application_credit_cost`).in("id", jobIds);
    if (response.error && /application_credit_cost/i.test(response.error.message || "")) {
      response = await supabase.from("jobs").select(fields).in("id", jobIds);
    }
    return response.error ? response : withDefaultApplicationCost(response);
  };
  const loadUnreadMessageCount = async () => {
    const pageSize = 100;
    let offset = 0;
    let count = 0;
    while (true) {
      const response = await supabase.rpc("list_user_conversations", { p_limit: pageSize, p_offset: offset });
      if (response.error) return response;
      const conversations = response.data || [];
      count += conversations.reduce(
        (total, conversation) => total + Number(conversation.unread_count || 0),
        0,
      );
      if (conversations.length < pageSize) return { ...response, count };
      offset += conversations.length;
    }
  };
  const requests = client
    ? [
        supabase.from("jobs").select("id", { count: "exact", head: true }).eq("client_user_id", user.id).in("status", ["published", "paused"]),
        supabase.from("jobs").select("id", { count: "exact", head: true }).eq("client_user_id", user.id).eq("status", "draft"),
        supabase.from("contracts").select("id", { count: "exact", head: true }).eq("client_user_id", user.id).in("status", CONTRACTS_IN_PROGRESS),
        supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null),
        supabase.from("saved_freelancers").select("freelancer_user_id", { count: "exact", head: true }).eq("client_user_id", user.id),
        supabase.from("payment_transactions").select("id", { count: "exact", head: true }).eq("payer_user_id", user.id),
      ]
    : [
        supabase.from("saved_jobs").select("job_id", { count: "exact", head: true }).eq("user_id", user.id),
        supabase.from("proposals").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id),
        supabase.from("job_invitations").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id).in("status", ["pending", "viewed"]),
        supabase.from("contracts").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id).in("status", CONTRACTS_IN_PROGRESS),
        supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null),
        loadUnreadMessageCount(),
        supabase.from("profiles").select("full_name,first_name,last_name,city,role,profile_review_status,onboarding_completed,profile_visibility,country_code,timezone,avatar_path").eq("id", user.id).maybeSingle(),
        supabase.from("freelancer_profiles").select("*").eq("user_id", user.id).maybeSingle(),
        loadRecommendedJobs(),
        supabase.from("saved_jobs").select("job_id,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(8),
        supabase.from("proposals").select("id,job_id,status,proposed_rate_minor,proposed_budget_minor,currency,submitted_at,updated_at").eq("freelancer_user_id", user.id).order("updated_at", { ascending: false }).limit(8),
        supabase.rpc("list_talent_invitations", { p_scope: "received" }),
        supabase.rpc("get_gospark_wallet"),
        supabase.from("freelancer_skills").select("skill_id,skills(name)").eq("freelancer_user_id", user.id).limit(20),
        supabase.from("portfolio_items").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id).eq("is_published", true),
        supabase.from("proposals").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id).in("status", ["submitted", "viewed", "shortlisted", "interview"]),
        supabase.rpc("freelancer_financial_summary"),
        supabase.from("work_experience").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id),
        supabase.from("education").select("id", { count: "exact", head: true }).eq("freelancer_user_id", user.id),
        supabase.from("freelancer_languages").select("language_code", { count: "exact", head: true }).eq("freelancer_user_id", user.id),
        supabase.from("stripe_connected_accounts").select("payouts_enabled,transfers_capability").eq("user_id", user.id).maybeSingle(),
      ];
  swapView(root, shell(
    client ? "Manage hiring from one clear view." : "Keep your profile, work and earnings moving.",
    client ? "Client workspace" : "Freelancer workspace",
    '<div class="pages-account-status">Loading your dashboard…</div>',
    { role, path },
  ));
  bindRoutes(root, onNavigate);
  const responses = await Promise.all(requests);
  const savedJobRows = client ? [] : responses[9]?.data || [];
  const proposalRows = client ? [] : responses[10]?.data || [];
  const invitationRows = client ? [] : responses[11]?.data || [];
  const relatedJobIds = client
    ? []
    : [...new Set([...savedJobRows, ...proposalRows].map((item) => item.job_id).filter(Boolean))];
  const relatedJobsResponse = await loadRelatedJobs(relatedJobIds);
  const visibleJobIds = client
    ? []
    : [...new Set([...(responses[8]?.data || []), ...(relatedJobsResponse.data || [])].map((job) => job.id).filter(Boolean))];
  const jobSkillsResponse = visibleJobIds.length
    ? await supabase.from("job_skills").select("job_id,skills(name)").in("job_id", visibleJobIds).order("importance", { ascending: false })
    : { data: [], error: null };
  const dashboardResponses = client
    ? responses
    : [...responses.filter((_, index) => index !== 12 && index !== 20), relatedJobsResponse, jobSkillsResponse];
  const relatedJobs = new Map((relatedJobsResponse.data || []).map((job) => [job.id, job]));
  const jobSkills = (jobSkillsResponse.data || []).reduce((result, item) => {
    const name = item.skills?.name;
    if (!name) return result;
    if (!result.has(item.job_id)) result.set(item.job_id, []);
    result.get(item.job_id).push(name);
    return result;
  }, new Map());
  const definitions = client
    ? [
        ["Open tasks", "/app/jobs?status=published", "Published and paused hiring work"],
        ["Draft tasks", "/app/jobs?status=draft", "Continue incomplete task posts"],
        ["Contracts in progress", "/app/contracts", CONTRACTS_IN_PROGRESS_HINT],
        ["Unread notifications", "/app/notifications?filter=unread", "Recent marketplace updates"],
        ["Saved talent", "/app/saved-talent", "Freelancers kept for later"],
        ["Payment records", "/app/payments", "Currency-separated transaction history"],
      ]
    : [
        ["Saved tasks", "/app/saved-jobs", "Opportunities saved for later"],
        ["Proposals", "/app/proposals", "Every proposal you have sent"],
        ["Open invitations", "/app/invitations", "Client invitations awaiting action"],
        ["Contracts in progress", "/app/contracts", CONTRACTS_IN_PROGRESS_HINT],
        ["Unread notifications", "/app/notifications?filter=unread", "Updates you have not seen"],
        ["Unread messages", "/app/messages", "Across all your conversations"],
      ];
  const quick = [["Post a task", "/app/jobs/new"], ["Find talent", "/find-talent"], ["Review proposals", "/app/proposals"], ["View contracts", "/app/contracts"], ["Open messages", "/app/messages"], ["Request managed talent", "/contact?subject=managed-services"]];
  const freelancerAccount = client ? null : responses[6]?.data;
  const freelancerProfile = client ? null : responses[7]?.data;
  const gosparkWallet = client || responses[12]?.error ? null : responses[12]?.data;
  const freelancerSkillNames = client ? [] : (responses[13]?.data || []).map((item) => item.skills?.name).filter(Boolean);
  const publishedPortfolioCount = client ? 0 : Number(responses[14]?.count || 0);
  const activeProposalResponse = client ? null : responses[15];
  const financialSummaryResponse = client ? null : responses[16];
  const workHistoryCount = client ? 0 : Number(responses[17]?.count || 0);
  const educationCount = client ? 0 : Number(responses[18]?.count || 0);
  const languageCount = client ? 0 : Number(responses[19]?.count || 0);
  const professionalTitle = freelancerProfile?.professional_title && !freelancerProfile.professional_title.includes("@")
    ? freelancerProfile.professional_title
    : "Professional profile";
  const profileSignalDefinitions = client ? [] : [
    [Boolean(freelancerAccount?.onboarding_completed), "Finish onboarding"],
    [Boolean(freelancerProfile?.professional_title && !freelancerProfile.professional_title.includes("@")), "Add a professional title"],
    [String(freelancerProfile?.bio || "").trim().length >= 80, "Write a complete professional summary"],
    [Boolean(freelancerProfile?.primary_category), "Choose a primary category"],
    [freelancerProfile?.years_experience != null, "Add years of experience"],
    [Boolean(freelancerProfile?.availability_status), "Set availability"],
    [Boolean(freelancerProfile?.weekly_capacity_hours), "Set weekly capacity"],
    [freelancerSkillNames.length >= 3, "Choose at least three skills"],
    [Boolean(freelancerAccount?.avatar_path), "Add a profile image"],
    [workHistoryCount > 0, "Add work history"],
    [educationCount > 0, "Add education"],
    [languageCount > 0, "Add a language"],
    [publishedPortfolioCount > 0, "Publish a portfolio item"],
  ];
  // The same weighted score the profile editor shows (features/profile/onboarding.js).
  const strength = client ? { percent: 0, next: null } : profileStrength("freelancer", {
    firstName: freelancerAccount?.first_name || String(freelancerAccount?.full_name || "").split(/\s+/)[0],
    lastName: freelancerAccount?.last_name || String(freelancerAccount?.full_name || "").split(/\s+/).slice(1).join(" "),
    hasAvatar: Boolean(freelancerAccount?.avatar_path),
    countryCode: freelancerAccount?.country_code,
    city: freelancerAccount?.city,
    timezone: freelancerAccount?.timezone,
    professionalTitle: freelancerProfile?.professional_title && !freelancerProfile.professional_title.includes("@") ? freelancerProfile.professional_title : "",
    primaryCategory: freelancerProfile?.primary_category,
    specialties: freelancerProfile?.specialties,
    skillIds: freelancerSkillNames,
    bio: freelancerProfile?.bio,
    hourlyRate: Number(freelancerProfile?.hourly_rate_minor || 0) / 100,
    weeklyCapacity: freelancerProfile?.weekly_capacity_hours,
    languages: languageCount > 0 ? [{ code: "listed" }] : [],
    workCount: workHistoryCount,
    educationCount,
    portfolioCount: publishedPortfolioCount,
    links: { linkedin: freelancerProfile?.linkedin_url, github: freelancerProfile?.github_url, behance: freelancerProfile?.behance_url, website: freelancerProfile?.website_url },
  });
  const profileCompletion = strength.percent;
  const profileMissing = [strength.next, ...profileSignalDefinitions.filter(([complete]) => !complete).map(([, label]) => label)].filter(Boolean).filter((item, index, list) => list.indexOf(item) === index);
  const payoutRow = client ? null : responses[20]?.data;
  const setupSteps = client ? null : freelancerSetupSteps({
    percent: strength.percent,
    next: strength.next,
    onboardingCompleted: freelancerAccount?.onboarding_completed,
    reviewStatus: freelancerAccount ? profileReviewState(freelancerAccount).status : "unknown",
    payoutReady: Boolean(payoutRow?.payouts_enabled && (payoutRow.transfers_capability ? payoutRow.transfers_capability === "active" : true)),
  });
  const recentJobs = client ? [] : responses[8]?.data || [];
  const compensation = (job) => {
    if (job.show_budget === false) return "Budget discussed with the client";
    const minimum = job.engagement_type === "hourly" ? job.hourly_min_minor : job.budget_min_minor;
    const maximum = job.engagement_type === "hourly" ? job.hourly_max_minor : job.budget_max_minor;
    if (minimum == null && maximum == null) return "Budget not specified";
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: job.currency || "USD",
      maximumFractionDigits: 0,
    });
    const range = minimum != null && maximum != null
      ? `${formatter.format(Number(minimum) / 100)}–${formatter.format(Number(maximum) / 100)}`
      : formatter.format(Number(minimum ?? maximum) / 100);
    return job.engagement_type === "hourly" ? `${range}/hr` : range;
  };
  const publishedDate = (value) => {
    if (!value) return "Publication date unavailable";
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? "Publication date unavailable" : `Posted ${shortDate(value)}`;
  };
  const readableStatus = (value) => { const text = String(value || "unknown").replaceAll("_", " "); return text.charAt(0).toUpperCase() + text.slice(1); };
  const savedJobs = savedJobRows
    .map((saved) => ({ saved, job: relatedJobs.get(saved.job_id) }))
    .filter(({ job }) => Boolean(job));
  const proposals = proposalRows.map((proposal) => ({
    proposal,
    job: relatedJobs.get(proposal.job_id) || null,
  }));
  const proposalSummary = proposalRows.reduce((result, proposal) => {
    const statusKey = String(proposal.status || "unknown");
    result[statusKey] = (result[statusKey] || 0) + 1;
    return result;
  }, {});
  const proposalOffer = ({ proposal, job }) => {
    const amount = job?.engagement_type === "hourly"
      ? proposal.proposed_rate_minor
      : proposal.proposed_budget_minor;
    if (amount == null) return "Offer not specified";
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: proposal.currency || job?.currency || "USD",
      maximumFractionDigits: 0,
    });
    const formatted = formatter.format(Number(amount) / 100);
    return job?.engagement_type === "hourly" ? `${formatted}/hr` : formatted;
  };
  const financialMetric = (field) => {
    if (financialSummaryResponse?.error) return "Unavailable";
    const rows = financialSummaryResponse?.data || [];
    if (!rows.length) return "No activity";
    return moneyByCurrency(rows, field);
  };
  const dashboardOverview = client ? [] : [
    ["Profile completion", "/app/profile", `${profileCompletion}%`, "Review and improve your freelancer profile"],
    ["Active proposals", "/app/proposals", countValue(activeProposalResponse), "Submitted, viewed, shortlisted or interviewing"],
    ["Open invitations", "/app/invitations", countValue(responses[2]), "Client invitations awaiting action"],
    ["Contracts in progress", "/app/contracts", countValue(responses[3]), CONTRACTS_IN_PROGRESS_HINT],
    ["Released earnings", "/app/earnings", financialMetric("released_minor"), "Paid to you, after fees"],
    ["Payments on the way", "/app/reports", financialMetric("pending_minor"), "Released by clients, still transferring"],
    ["Unread messages", "/app/messages", countValue(responses[5]), "Across all your conversations"],
    ["Tasks for you", "/find-work", responses[8]?.error ? "Unavailable" : `${recentJobs.length.toLocaleString()}${recentJobs.length >= 12 ? "+" : ""}`, "Open tasks listed below"],
  ];
  const invitationDate = (value) => {
    if (!value) return "No expiry date";
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? "No expiry date" : `Expires ${shortDate(value)}`;
  };
  const shortDescription = (value) => {
    const clean = String(value || "").replace(/\s+/g, " ").trim();
    return clean.length > 245 ? `${clean.slice(0, 242).trimEnd()}…` : clean;
  };
  const renderJobCards = (jobs, actionLabel = "View opportunity") => `
    <div class="freelancer-dashboard-jobs">
      ${jobs.map((job) => `<article>
        <a href="/jobs/${escapeHtml(job.slug)}" data-account-route="/jobs/${escapeHtml(job.slug)}">
          <div class="freelancer-job-heading">
            <div><span>${escapeHtml(job.show_engagement === false ? "opportunity" : (job.engagement_type || "opportunity").replaceAll("_", " "))}</span><em>${Number(job.application_credit_cost ?? 4)} Sparks</em></div>
            <small>${escapeHtml(publishedDate(job.published_at))}</small>
          </div>
          <h3>${escapeHtml(job.title)}</h3>
          <p class="freelancer-job-description">${escapeHtml(shortDescription(job.description) || "Review the complete opportunity for details.")}</p>
          <dl class="freelancer-job-facts">
            <div><dt>Experience</dt><dd>${escapeHtml(job.experience_level?.replaceAll("_", " ") || "Not specified")}</dd></div>
            <div><dt>Commitment</dt><dd>${escapeHtml([job.estimated_duration, job.weekly_hours ? `${job.weekly_hours} hrs/week` : ""].filter(Boolean).join(" · ") || "Flexible")}</dd></div>
            <div><dt>Location</dt><dd>${escapeHtml(job.location_type?.replaceAll("_", " ") || "Not specified")}</dd></div>
          </dl>
          ${(jobSkills.get(job.id) || []).length ? `<div class="freelancer-job-skills" aria-label="Requested skills">${jobSkills.get(job.id).slice(0, 6).map((skill) => `<span>${escapeHtml(skill)}</span>`).join("")}</div>` : ""}
          <footer>
            <strong>${escapeHtml(compensation(job))}<small>${escapeHtml(job.category || "Marketplace opportunity")}</small></strong>
            <span>${escapeHtml(actionLabel)} <b aria-hidden="true">→</b></span>
          </footer>
        </a>
      </article>`).join("")}
    </div>`;
  const clientDashboard = `
    ${dashboardResponses.some((response) => response.error) ? '<div class="pages-account-status error" role="alert">Some dashboard figures could not be loaded. Refresh the page to try again.</div>' : ""}
    <section class="pages-account-metrics">
      ${definitions.map(([label, href, note], index) => `<a href="${href}" data-account-route="${href}"><span>${label}</span><strong>${countValue(responses[index])}</strong><small>${note}</small></a>`).join("")}
    </section>
    <section class="pages-account-panel"><span>Next actions</span><h2>Continue your work</h2><div class="pages-account-actions">${quick.map(([label, href]) => `<a href="${href}" data-account-route="${href}">${label}<b aria-hidden="true">→</b></a>`).join("")}</div></section>
  `;
  const freelancerDashboard = `
    ${dashboardResponses.some((response) => response.error) ? '<div class="pages-account-status error" role="alert">Some dashboard figures could not be loaded. Refresh the page to try again.</div>' : ""}
    ${freelancerSetupMarkup(setupSteps)}
    <section class="freelancer-dashboard-command">
      <div>
        <span>Your opportunity workspace</span>
        <h2>Find relevant work. Apply with purpose.</h2>
        <p>Browse open tasks, send tailored proposals and keep client conversations, contracts and earnings together in one place.</p>
      </div>
      <a href="/find-work" data-account-route="/find-work">Browse all opportunities <b aria-hidden="true">→</b></a>
    </section>
    <section class="freelancer-overview-grid" aria-label="Freelancer workspace overview">
      ${dashboardOverview.map(([label, href, value, note]) => `<a href="${href}" data-account-route="${href}">
        <span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small>
      </a>`).join("")}
    </section>
    <form class="freelancer-dashboard-search" id="freelancer-dashboard-search" role="search">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>
      <label class="sr-only" for="freelancer-job-search">Search published tasks</label>
      <input id="freelancer-job-search" name="query" type="search" placeholder="Search for tasks, skills or categories">
      <button type="submit">Search tasks</button>
    </form>
    <div class="freelancer-dashboard-tabs" role="tablist" aria-label="Freelancer opportunity views">
      <button id="freelancer-tab-recent" type="button" role="tab" aria-selected="true" aria-controls="freelancer-panel-recent" tabindex="0" data-dashboard-tab="recent">Most recent</button>
      <button id="freelancer-tab-saved" type="button" role="tab" aria-selected="false" aria-controls="freelancer-panel-saved" tabindex="-1" data-dashboard-tab="saved">Saved tasks <span>${countValue(responses[0])}</span></button>
      <button id="freelancer-tab-proposals" type="button" role="tab" aria-selected="false" aria-controls="freelancer-panel-proposals" tabindex="-1" data-dashboard-tab="proposals">My proposals <span>${countValue(responses[1])}</span></button>
      <button id="freelancer-tab-invitations" type="button" role="tab" aria-selected="false" aria-controls="freelancer-panel-invitations" tabindex="-1" data-dashboard-tab="invitations">Invitations <span>${countValue(responses[2])}</span></button>
    </div>
    <div class="freelancer-dashboard-workspace">
      <div class="freelancer-dashboard-tab-panels">
        <section class="freelancer-dashboard-feed" id="freelancer-panel-recent" role="tabpanel" aria-labelledby="freelancer-tab-recent" tabindex="0" data-dashboard-panel="recent">
          <header>
            <div>
              <span>Public marketplace</span>
              <h2>Latest opportunities</h2>
            </div>
            <a href="/find-work" data-account-route="/find-work">Open Find Work</a>
          </header>
          ${recentJobs.length ? renderJobCards(recentJobs) : `<div class="freelancer-dashboard-empty">
            <strong>No public tasks are available right now.</strong>
            <p>New published opportunities will appear here. You can still review saved tasks or strengthen your profile.</p>
            <div><a href="/app/saved-jobs" data-account-route="/app/saved-jobs">Open saved tasks page</a><a href="/app/profile/edit" data-account-route="/app/profile/edit">Improve your profile</a></div>
          </div>`}
        </section>
        <section class="freelancer-dashboard-feed" id="freelancer-panel-saved" role="tabpanel" aria-labelledby="freelancer-tab-saved" tabindex="0" data-dashboard-panel="saved" hidden>
          <header>
            <div>
              <span>Your shortlist</span>
              <h2>Saved tasks</h2>
            </div>
            <a href="/app/saved-jobs" data-account-route="/app/saved-jobs">Open saved tasks page</a>
          </header>
          ${savedJobs.length ? renderJobCards(savedJobs.map(({ job }) => job), "Review saved task") : `<div class="freelancer-dashboard-empty">
            <strong>You have not saved any tasks yet.</strong>
            <p>Use the save control while browsing work to keep relevant opportunities together.</p>
            <div><a href="/find-work" data-account-route="/find-work">Browse opportunities</a></div>
          </div>`}
        </section>
        <section class="freelancer-dashboard-feed" id="freelancer-panel-proposals" role="tabpanel" aria-labelledby="freelancer-tab-proposals" tabindex="0" data-dashboard-panel="proposals" hidden>
          <header>
            <div>
              <span>Your proposals</span>
              <h2>Proposal activity</h2>
            </div>
            <a href="/app/proposals" data-account-route="/app/proposals">Open proposals page</a>
          </header>
          ${proposals.length ? `<div class="freelancer-dashboard-records">
            ${proposals.map((entry) => `<article>
              <div>
                <span class="freelancer-record-status">${escapeHtml(readableStatus(entry.proposal.status))}</span>
                <small>${escapeHtml(publishedDate(entry.proposal.updated_at).replace("Posted", "Updated"))}</small>
              </div>
              <h3>${escapeHtml(entry.job?.title || "Task details are no longer available")}</h3>
              <p>Your offer: <strong>${escapeHtml(proposalOffer(entry))}</strong></p>
              ${entry.job ? `<a href="/jobs/${escapeHtml(entry.job.slug)}" data-account-route="/jobs/${escapeHtml(entry.job.slug)}">View related task <b aria-hidden="true">→</b></a>` : ""}
            </article>`).join("")}
          </div>` : `<div class="freelancer-dashboard-empty">
            <strong>No proposals submitted yet.</strong>
            <p>When you send a proposal, its latest status appears here.</p>
            <div><a href="/find-work" data-account-route="/find-work">Find work</a></div>
          </div>`}
        </section>
        <section class="freelancer-dashboard-feed" id="freelancer-panel-invitations" role="tabpanel" aria-labelledby="freelancer-tab-invitations" tabindex="0" data-dashboard-panel="invitations" hidden>
          <header>
            <div>
              <span>Client interest</span>
              <h2>Invitations</h2>
            </div>
            <a href="/app/invitations" data-account-route="/app/invitations">Open invitations page</a>
          </header>
          ${invitationRows.length ? `<div class="freelancer-dashboard-records">
            ${invitationRows.slice(0, 8).map((invitation) => `<article>
              <div>
                <span class="freelancer-record-status">${escapeHtml(readableStatus(invitation.status))}</span>
                <small>${escapeHtml(invitationDate(invitation.expires_at))}</small>
              </div>
              <h3>${escapeHtml(invitation.job_title || "Invitation details")}</h3>
              <p>${escapeHtml(invitation.message || "A client invited you to review this opportunity.")}</p>
              ${invitation.job_slug ? `<a href="/jobs/${escapeHtml(invitation.job_slug)}" data-account-route="/jobs/${escapeHtml(invitation.job_slug)}">Review opportunity <b aria-hidden="true">→</b></a>` : ""}
            </article>`).join("")}
          </div>` : `<div class="freelancer-dashboard-empty">
            <strong>No invitations received yet.</strong>
            <p>When a client invites you to a task, it appears here. A complete profile helps clients find you.</p>
            <div><a href="/app/profile/edit" data-account-route="/app/profile/edit">Strengthen your profile</a></div>
          </div>`}
        </section>
      </div>
      <aside class="freelancer-dashboard-rail" aria-label="Freelancer account summary">
        <section class="freelancer-profile-card">
          <div class="freelancer-profile-card-top">
            <span aria-hidden="true">${escapeHtml(initials(freelancerAccount?.full_name, "F"))}</span>
            <div>
              <strong>${escapeHtml(freelancerAccount?.full_name || "Your freelancer profile")}</strong>
              <small>${escapeHtml(professionalTitle)}</small>
            </div>
          </div>
          <div class="freelancer-profile-progress">
            <span><b>Profile strength</b><strong>${profileCompletion}%</strong></span>
            <div role="progressbar" aria-label="Profile strength" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${profileCompletion}"><i style="width:${profileCompletion}%"></i></div>
          </div>
          ${profileMissing.length ? `<div class="freelancer-profile-next"><strong>Recommended next steps</strong><ul>${profileMissing.slice(0, 3).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></div>` : '<div class="freelancer-profile-next complete"><strong>Profile ready</strong><p>Your professional profile includes every recommended section.</p></div>'}
          <dl>
            <div><dt>Profile</dt><dd>${freelancerAccount?.onboarding_completed ? "Complete" : "Needs attention"}</dd></div>
            <div><dt>Visibility</dt><dd>${escapeHtml(VISIBILITY_LABELS[freelancerAccount?.profile_visibility] || "Private")}</dd></div>
            <div><dt>Availability</dt><dd>${escapeHtml(AVAILABILITY_LABELS[freelancerProfile?.availability_status] || "Not set")}</dd></div>
            <div><dt>Capacity</dt><dd>${freelancerProfile?.weekly_capacity_hours == null ? "Not set" : `${Number(freelancerProfile.weekly_capacity_hours)} hrs/week`}</dd></div>
          </dl>
          <a href="/app/profile" data-account-route="/app/profile">Review profile <b aria-hidden="true">→</b></a>
        </section>
        <section class="freelancer-rail-card freelancer-reach-card">
          <header><span>Reach more clients</span><a href="/app/profile/edit" data-account-route="/app/profile/edit">Edit</a></header>
          <dl>
            <div><dt>Availability</dt><dd>${escapeHtml(AVAILABILITY_LABELS[freelancerProfile?.availability_status] || "Not set")}</dd></div>
            <div><dt>Public portfolio</dt><dd>${publishedPortfolioCount} item${publishedPortfolioCount === 1 ? "" : "s"}</dd></div>
            <div><dt>Working timezone</dt><dd>${escapeHtml((freelancerAccount?.timezone || "Not set").replaceAll("_", " "))}</dd></div>
          </dl>
          <p>Keep availability and portfolio details current so clients can assess fit before starting a conversation.</p>
        </section>
        <section class="freelancer-rail-card freelancer-gospark-card">
          <header><span>Sparks</span><small>Credits for proposals</small></header>
          ${gosparkWallet ? `<strong>${Number(gosparkWallet.balance || 0).toLocaleString()}</strong>
            <p>Each public task shows how many Sparks a proposal costs. Applying to a task you were invited to is free.</p>
            <a href="/app/sparks" data-account-route="/app/sparks">Buy or review Sparks <b aria-hidden="true">→</b></a>` : `<strong aria-label="Spark balance unavailable">—</strong>
            <p>Your Spark balance is temporarily unavailable. Please try again shortly.</p>
            <a href="/app/support" data-account-route="/app/support">Contact support <b aria-hidden="true">→</b></a>`}
        </section>
        <section class="freelancer-rail-card freelancer-preferences-card">
          <header><span>Work preferences</span><a href="/app/profile/edit" data-account-route="/app/profile/edit">Edit</a></header>
          <dl>
            <div><dt>Matching</dt><dd>${freelancerSkillNames.length ? "Skill-aligned" : "Add skills"}</dd></div>
            <div><dt>Location</dt><dd>${escapeHtml(countryName(freelancerAccount?.country_code) || "Not set")}</dd></div>
            <div><dt>Weekly capacity</dt><dd>${freelancerProfile?.weekly_capacity_hours ? `${Number(freelancerProfile.weekly_capacity_hours)} hours` : "Not set"}</dd></div>
          </dl>
          ${freelancerSkillNames.length ? `<div class="freelancer-preference-skills">${freelancerSkillNames.slice(0, 5).map((skill) => `<span>${escapeHtml(skill)}</span>`).join("")}</div>` : `<p>Add skills to improve the relevance of opportunities shown here.</p>`}
        </section>
        <section class="freelancer-rail-card freelancer-proposal-card">
          <header><span>Proposal activity</span><a href="/app/proposals" data-account-route="/app/proposals">View all</a></header>
          <div>
            <span><b>${Number(proposalSummary.submitted || 0)}</b>Submitted</span>
            <span><b>${Number(proposalSummary.viewed || 0) + Number(proposalSummary.shortlisted || 0) + Number(proposalSummary.interview || 0)}</b>In review</span>
            <span><b>${Number(proposalSummary.accepted || 0)}</b>Accepted</span>
          </div>
        </section>
      </aside>
    </div>
  `;
  swapView(root, shell(
    client ? "Manage hiring from one clear view." : "Your work, opportunities and progress in one place.",
    client ? "Client workspace" : "Freelancer workspace",
    client ? clientDashboard : freelancerDashboard,
    { role, path },
  ));
  bindRoutes(root, onNavigate);
  root.querySelector("#freelancer-dashboard-search")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("query");
    onNavigate(`/find-work${String(query || "").trim() ? `?q=${encodeURIComponent(String(query).trim())}` : ""}`);
  });
  const dashboardTabs = [...root.querySelectorAll("[data-dashboard-tab]")];
  const activateDashboardTab = (nextTab, focus = false) => {
    if (!nextTab) return;
    dashboardTabs.forEach((tab) => {
      const selected = tab === nextTab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    root.querySelectorAll("[data-dashboard-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.dashboardPanel !== nextTab.dataset.dashboardTab;
    });
    if (focus) nextTab.focus();
  };
  dashboardTabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateDashboardTab(tab));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % dashboardTabs.length;
      if (event.key === "ArrowLeft") nextIndex = (index - 1 + dashboardTabs.length) % dashboardTabs.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = dashboardTabs.length - 1;
      if (nextIndex == null) return;
      event.preventDefault();
      activateDashboardTab(dashboardTabs[nextIndex], true);
    });
  });
}

function gosparkPrice(pack) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: pack.currency || "USD",
    }).format(Number(pack.amountMinor || 0) / 100);
  } catch {
    return `${pack.currency || "USD"} ${(Number(pack.amountMinor || 0) / 100).toFixed(2)}`;
  }
}

function gosparkLedgerDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Date unavailable" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function paymentCopyLabel(testMode) {
  return testMode ? "Test checkout" : "Secure checkout";
}

async function gosparkPage(context) {
  const { root, supabase, role, path, onNavigate } = context;
  swapView(root, shell(
    "Use Sparks to pursue the right opportunities.",
    "Application credits",
    '<div class="pages-account-status">Loading your Sparks…</div>',
    { role, path },
  ));
  bindRoutes(root, onNavigate);

  const [{ data: wallet, error }, payCopy] = await Promise.all([
    supabase.rpc("get_gospark_wallet"),
    loadPaymentMode(supabase),
  ]);
  if (error || !wallet) {
    swapView(root, shell(
      "Use Sparks to pursue the right opportunities.",
      "Application credits",
      `<div id="pages-account-status"><div class="pages-account-status error" role="alert">${escapeHtml(friendlyError(error, "Your Spark balance is temporarily unavailable. Please try again in a few minutes."))}</div></div>
       <section class="pages-account-panel gospark-explainer"><h2>What are Sparks?</h2><p>Sparks are credits you use to send proposals on public tasks. A typical proposal costs 4 Sparks; each task shows its exact cost before you apply. Sparks have no cash value and cannot be withdrawn or transferred. Applying to a task you were invited to is free.</p><a href="/app/support" data-account-route="/app/support">Contact support</a></section>`,
      { role, path },
    ));
    bindRoutes(root, onNavigate);
    return;
  }

  const packs = Array.isArray(wallet.packs) ? wallet.packs : [];
  const ledger = Array.isArray(wallet.ledger) ? wallet.ledger : [];
  swapView(root, shell(
    "Use Sparks to pursue the right opportunities.",
    "Application credits",
    `<section class="gospark-wallet-hero">
       <div><span>Available balance</span><strong>${Number(wallet.balance || 0).toLocaleString()}</strong><small>Sparks</small></div>
       <div><h2>Spend Sparks on the tasks that fit you best.</h2><p>Every public task shows its Spark cost before you apply. Sparks are only taken from your balance when your proposal is submitted; saving a draft is free.</p><a href="/find-work" data-account-route="/find-work">Find relevant work <b aria-hidden="true">→</b></a></div>
     </section>
     <div id="pages-account-status" aria-live="polite"></div>
     <section class="pages-account-panel gospark-pack-section">
       <div class="gospark-section-heading"><div><span>Top up</span><h2>Buy more Sparks</h2></div><small>${escapeHtml(payCopy.checkoutNote)}</small></div>
       <div class="gospark-pack-grid">
         ${packs.map((pack) => `<article>
           <span>${escapeHtml(pack.name)}</span>
           <strong>${Number(pack.credits || 0).toLocaleString()} <small>Sparks</small></strong>
           <p>${escapeHtml(pack.description || "Sparks for proposals on public tasks.")}</p>
           <div><b>${escapeHtml(gosparkPrice(pack))}</b><small>${escapeHtml(payCopy.testMode || pack.testMode ? paymentCopyLabel(true) : payCopy.checkoutLabel)}</small></div>
           <button type="button" data-gospark-pack="${escapeHtml(pack.code)}" data-gospark-credits="${Number(pack.credits || 0)}">${escapeHtml(payCopy.checkoutButton)}</button>
         </article>`).join("")}
       </div>
       <p class="gospark-terms">Sparks used on a submitted proposal are not refunded. Sparks are not money and cannot be transferred or withdrawn. Applying to a task you were invited to costs nothing.</p>
     </section>
     <section class="pages-account-panel gospark-history">
       <div class="gospark-section-heading"><div><span>History</span><h2>Spark activity</h2></div><small>Every top-up and proposal, newest first</small></div>
       ${ledger.length ? `<div>${ledger.map((entry) => `<article>
         <span class="${Number(entry.delta) > 0 ? "positive" : "negative"}">${Number(entry.delta) > 0 ? "+" : ""}${Number(entry.delta)}</span>
         <div><strong>${escapeHtml(sparksText(entry.description || String(entry.type || "Activity").replaceAll("_", " ")))}</strong><small>${escapeHtml(gosparkLedgerDate(entry.createdAt))}</small></div>
         <b>${Number(entry.balanceAfter || 0)} balance</b>
       </article>`).join("")}</div>` : `<div class="freelancer-dashboard-empty"><strong>No Spark activity yet.</strong><p>Your welcome Sparks, top-ups and proposals will appear here.</p></div>`}
     </section>`,
    { role, path },
  ));
  bindRoutes(root, onNavigate);

  root.querySelectorAll("[data-gospark-pack]").forEach((button) => {
    button.addEventListener("click", async () => {
      const packCode = button.dataset.gosparkPack;
      const credits = Number(button.dataset.gosparkCredits || 0);
      const confirmed = await confirmDialog({
        title: `Buy ${credits} Sparks?`,
        message: payCopy.checkoutConfirm,
        confirmLabel: "Continue to checkout",
      });
      if (!confirmed) return;

      button.disabled = true;
      const originalLabel = button.textContent;
      button.textContent = "Preparing secure checkout…";
      status(root, payCopy.checkoutPreparing);
      const storageKey = `goworkora.gosparks.purchase.${packCode}`;
      let idempotencyKey = sessionStorage.getItem(storageKey);
      if (!idempotencyKey) {
        idempotencyKey = `gosparks:${packCode}:${crypto.randomUUID()}`;
        sessionStorage.setItem(storageKey, idempotencyKey);
      }
      const result = await supabase.functions.invoke("stripe-buy-gosparks", {
        body: { packCode, idempotencyKey },
      });
      const checkoutUrl = safeStripeNavigationUrl(result.data?.checkoutUrl);
      if (result.error || (!checkoutUrl && result.data?.status !== "succeeded")) {
        button.disabled = false;
        button.textContent = originalLabel;
        status(root, friendlyError(result.error, payCopy.checkoutFailed), "error");
        return;
      }
      if (result.data?.status === "succeeded") {
        sessionStorage.removeItem(storageKey);
        status(root, "This Spark purchase has already been completed.", "success");
        button.disabled = false;
        button.textContent = originalLabel;
        return;
      }
      location.assign(checkoutUrl);
    });
  });
}

function companySlug(name) {
  const base = String(name || "company").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "company";
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

async function companyContext(supabase, userId) {
  let profileResult = await supabase.from("client_profiles").select("company_id,job_title,department,hiring_role,language_code,hiring_categories,typical_project_size,preferred_engagement_type,preferred_currency,billing_country").eq("user_id", userId).maybeSingle();
  if (profileResult.error && /department|hiring_role|language_code|typical_project_size|preferred_engagement_type/i.test(profileResult.error.message || "")) {
    profileResult = await supabase.from("client_profiles").select("company_id,job_title,hiring_categories,preferred_currency,billing_country").eq("user_id", userId).maybeSingle();
  }
  if (profileResult.error || !profileResult.data?.company_id) return { profileResult, company: null, membership: null };
  const companyId = profileResult.data.company_id;
  const [companyResult, membershipResult] = await Promise.all([
    supabase.from("companies").select("id,owner_user_id,name,slug,website,logo_path,description,industry,company_size,country_code,verification_status").eq("id", companyId).maybeSingle(),
    supabase.from("company_members").select("role,status").eq("company_id", companyId).eq("user_id", userId).maybeSingle(),
  ]);
  return { profileResult, company: companyResult.data || null, companyError: companyResult.error, membership: membershipResult.data || null };
}

async function loadMyCompanyInvitations(supabase) {
  const { data, error } = await supabase.rpc("list_my_company_invitations");
  return error ? [] : data || [];
}

function myCompanyInvitationsMarkup(supabase, invitations) {
  if (!invitations.length) return "";
  return `<section class="pages-account-panel client-company-invitations" aria-labelledby="my-company-invitations-title">
    <span>Invitations</span><h2 id="my-company-invitations-title">You’re invited to join ${invitations.length === 1 ? "a company" : "companies"}</h2>
    <p>Joining gives you the access that comes with the role below. The company’s owner and administrators can change or remove it later.</p>
    <div class="client-member-list">${invitations.map((invitation) => {
      const logo = invitation.company_logo_path ? supabase.storage.from("company-logos").getPublicUrl(invitation.company_logo_path).data.publicUrl : "";
      return `<article data-my-invitation="${escapeHtml(invitation.id)}">${logo ? `<img src="${escapeHtml(logo)}" width="40" height="40" alt="">` : `<span class="client-company-placeholder" aria-hidden="true">${escapeHtml(initials(invitation.company_name))}</span>`}<div><strong>${escapeHtml(invitation.company_name)}</strong><small>${escapeHtml(invitation.invited_by_name)} invited you as ${escapeHtml(COMPANY_ROLE_LABELS[invitation.role] || "Member")} · Expires ${escapeHtml(shortDate(invitation.expires_at))}</small></div><div class="pages-account-button-row"><button type="button" class="pages-account-button" data-invitation-response="accept">Accept</button><button type="button" data-invitation-response="decline">Decline</button></div></article>`;
    }).join("")}</div>
  </section>`;
}

function bindMyCompanyInvitations(root, context, rerender) {
  root.querySelectorAll("[data-my-invitation] [data-invitation-response]").forEach((button) => button.addEventListener("click", async () => {
    const row = button.closest("[data-my-invitation]");
    const accept = button.dataset.invitationResponse === "accept";
    row.querySelectorAll("button").forEach((item) => { item.disabled = true; });
    status(root, accept ? "Joining the company…" : "Declining the invitation…");
    const { error } = await context.supabase.rpc("respond_company_invitation", { p_invitation_id: row.dataset.myInvitation, p_accept: accept });
    if (error) {
      row.querySelectorAll("button").forEach((item) => { item.disabled = false; });
      status(root, /expired|no longer available/i.test(error.message || "") ? serverMessage(error) : friendlyError(error, "We couldn’t answer that invitation. Please try again."), "error");
      return;
    }
    await rerender(context);
    status(root, accept ? "You’ve joined the company." : "Invitation declined.", "success");
  }));
}

async function companyPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  swapView(root, shell("Company profile", "Client workspace", '<div class="pages-account-status">Loading company information…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  const [loaded, myInvitations] = await Promise.all([companyContext(supabase, user.id), loadMyCompanyInvitations(supabase)]);
  if (loaded.profileResult.error || loaded.companyError) {
    status(root, "Company information could not be loaded.", "error");
    return;
  }
  const company = loaded.company || {};
  const clientProfile = loaded.profileResult.data || {};
  const canManageCompany = !loaded.company || ["owner", "admin"].includes(loaded.membership?.role);
  const logoUrl = company.logo_path ? supabase.storage.from("company-logos").getPublicUrl(company.logo_path).data.publicUrl : "";
  swapView(root, shell("Company profile", "Client workspace", `
    ${myCompanyInvitationsMarkup(supabase, myInvitations)}
    <section class="client-company-intro pages-account-panel">
      ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" width="96" height="96" alt="${escapeHtml(company.name || "Company")} logo">` : `<span class="client-company-placeholder" aria-hidden="true">${escapeHtml(initials(company.name))}</span>`}
      <div><span>Company workspace</span><h2>${escapeHtml(company.name || "Set up your company")}</h2><p>Freelancers see your company name, industry, size and description on your task posts. Keep them accurate so the right people apply.</p></div>
    </section>
    <form id="company-form" class="pages-account-panel pages-account-form">
      <p>${loaded.company ? `Verification: <strong>${escapeHtml(COMPANY_VERIFICATION_LABELS[company.verification_status] || COMPANY_VERIFICATION_LABELS.unverified)}</strong> · Your role: <strong>${escapeHtml(COMPANY_ROLE_LABELS[loaded.membership?.role] || "Member")}</strong>` : "Add your company so freelancers know who they will be working with."}</p>
      ${canManageCompany ? "" : '<div class="pages-account-status">Only the company owner or an administrator can change these details.</div>'}
      <div class="pages-account-form-grid">
        <label>Company name<input name="name" value="${escapeHtml(company.name || "")}" minlength="2" maxlength="160" required ${canManageCompany ? "" : "disabled"}></label>
        <label>Industry<input name="industry" value="${escapeHtml(company.industry || "")}" maxlength="120" ${canManageCompany ? "" : "disabled"}></label>
        <label>Company size<select name="company_size" ${canManageCompany ? "" : "disabled"}><option value="">Not specified</option>${COMPANY_SIZE_LABELS.map(([size, label]) => `<option value="${size}" ${company.company_size === size ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label>Country<select name="country_code" ${canManageCompany ? "" : "disabled"}>${countryOptions(company.country_code)}</select></label>
        <label>Website <small>(optional)</small><input name="website" type="url" value="${escapeHtml(company.website || "")}" placeholder="https://example.com" ${canManageCompany ? "" : "disabled"}></label>
        <label>Company logo <small>(JPG, PNG or WebP; 5 MB)</small><input name="logo" type="file" accept="image/jpeg,image/png,image/webp" ${canManageCompany ? "" : "disabled"}></label>
      </div>
      <label>Description<textarea name="description" maxlength="2000" rows="5" ${canManageCompany ? "" : "disabled"}>${escapeHtml(company.description || "")}</textarea></label>
      <div class="pages-account-button-row">${canManageCompany ? `<button class="pages-account-button" type="submit">${loaded.company ? "Save company profile" : "Create company profile"}</button>` : ""}<a href="/app/company/members" data-account-route="/app/company/members">Manage team members</a></div>
    </form>
    <form id="client-hiring-profile-form" class="pages-account-panel pages-account-form">
      <span>Your hiring profile</span><h2>Your role and hiring preferences</h2><p>Used to pre-fill new task posts and tailor talent suggestions. Changing them does not change your access.</p>
      <div class="pages-account-form-grid">
        <label>Job title<input name="job_title" value="${escapeHtml(clientProfile.job_title || "")}" maxlength="120"></label>
        <label>Department<input name="department" value="${escapeHtml(clientProfile.department || "")}" maxlength="120"></label>
        <label>Hiring responsibility<input name="hiring_role" value="${escapeHtml(clientProfile.hiring_role || "")}" maxlength="120" placeholder="Hiring manager"></label>
        <label>Language<input name="language_code" value="${escapeHtml(clientProfile.language_code || "en")}" maxlength="5" placeholder="en"></label>
        <label>Typical project size<select name="typical_project_size"><option value="">Not specified</option>${[["under-1k", "Under 1,000"], ["1k-5k", "1,000–5,000"], ["5k-25k", "5,000–25,000"], ["25k-plus", "25,000+"], ["ongoing", "Ongoing work"]].map(([value, label]) => `<option value="${value}" ${clientProfile.typical_project_size === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label>Preferred engagement<select name="preferred_engagement_type"><option value="">Not specified</option>${[["hourly", "Hourly"], ["fixed", "Fixed price"], ["managed", "Managed service"], ["flexible", "Flexible"]].map(([value, label]) => `<option value="${value}" ${clientProfile.preferred_engagement_type === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label>Preferred currency<input name="preferred_currency" value="${escapeHtml(clientProfile.preferred_currency || "USD")}" maxlength="3" required></label>
        <label>Billing country<select name="billing_country">${countryOptions(clientProfile.billing_country)}</select></label>
      </div>
      <label>Hiring categories <small>(comma separated)</small><input name="hiring_categories" value="${escapeHtml((clientProfile.hiring_categories || []).join(", "))}" maxlength="600" placeholder="Software Development, Design"></label>
      <button class="pages-account-button" type="submit">Save hiring profile</button>
    </form>`, { role, path }));
  bindRoutes(root, onNavigate);
  bindMyCompanyInvitations(root, context, companyPage);
  root.querySelector("#company-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    const payload = {
      name: String(form.get("name") || "").trim(),
      industry: String(form.get("industry") || "").trim(),
      company_size: String(form.get("company_size") || "") || null,
      country_code: String(form.get("country_code") || "").trim().toUpperCase() || null,
      website: String(form.get("website") || "").trim() || null,
      description: String(form.get("description") || "").trim(),
    };
    const logo = form.get("logo");
    if (logo instanceof File && logo.size) {
      const extension = String(logo.name || "").split(".").pop()?.toLowerCase();
      if (!COMPANY_LOGO_TYPES.has(extension) || COMPANY_LOGO_TYPES.get(extension) !== logo.type || logo.size > 5 * 1024 * 1024) {
        status(root, "Choose a JPG, PNG or WebP company logo no larger than 5 MB.", "error");
        return;
      }
    }
    button.disabled = true;
    status(root, loaded.company ? "Saving company profile…" : "Creating company profile…");
    let saveError;
    let companyId = loaded.company?.id || null;
    if (loaded.company) {
      ({ error: saveError } = await supabase.from("companies").update(payload).eq("id", loaded.company.id));
    } else {
      const { data: created, error: createError } = await supabase.from("companies").insert({ ...payload, owner_user_id: user.id, slug: companySlug(payload.name) }).select("id").single();
      saveError = createError;
      companyId = created?.id || null;
      if (!saveError) ({ error: saveError } = await supabase.from("client_profiles").update({ company_id: companyId }).eq("user_id", user.id));
    }
    if (!saveError && companyId && logo instanceof File && logo.size) {
      const extension = String(logo.name).split(".").pop().toLowerCase();
      const pathName = `${companyId}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage.from("company-logos").upload(pathName, logo, { contentType: logo.type, upsert: false });
      saveError = upload.error;
      if (!saveError) {
        const update = await supabase.from("companies").update({ logo_path: pathName }).eq("id", companyId);
        saveError = update.error;
        if (!saveError && company.logo_path) await supabase.storage.from("company-logos").remove([company.logo_path]);
      }
    }
    button.disabled = false;
    if (saveError) {
      status(root, friendlyError(saveError, "The company profile could not be saved."), "error");
      return;
    }
    await companyPage(context);
    status(root, "Company profile saved.", "success");
  });
  root.querySelector("#client-hiring-profile-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    const profilePayload = {
      job_title: String(form.get("job_title") || "").trim(),
      department: String(form.get("department") || "").trim(),
      hiring_role: String(form.get("hiring_role") || "").trim(),
      language_code: String(form.get("language_code") || "en").trim(),
      typical_project_size: String(form.get("typical_project_size") || "") || null,
      preferred_engagement_type: String(form.get("preferred_engagement_type") || "") || null,
      preferred_currency: String(form.get("preferred_currency") || "USD").trim().toUpperCase(),
      billing_country: String(form.get("billing_country") || "").trim().toUpperCase() || null,
      hiring_categories: String(form.get("hiring_categories") || "").split(",").map((value) => value.trim()).filter(Boolean).slice(0, 20),
    };
    button.disabled = true;
    status(root, "Saving hiring preferences…");
    const { error } = await supabase.from("client_profiles").update(profilePayload).eq("user_id", user.id);
    button.disabled = false;
    status(root, error ? friendlyError(error, "Your hiring preferences could not be saved. Please try again.") : "Hiring profile saved.", error ? "error" : "success");
  });
}

async function companyMembersPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  swapView(root, shell("Company members", "Delegated access", '<div class="pages-account-status">Loading company members…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  const [loaded, myInvitations] = await Promise.all([companyContext(supabase, user.id), loadMyCompanyInvitations(supabase)]);
  if (loaded.profileResult.error || loaded.companyError) {
    status(root, "Company membership information could not be loaded.", "error");
    return;
  }
  const invitationsForMe = myCompanyInvitationsMarkup(supabase, myInvitations);
  if (!loaded.company) {
    swapView(root, shell("Company members", "Delegated access", `${invitationsForMe}<section class="pages-account-panel"><h2>No company profile yet</h2><p>Create your company profile to invite teammates, or accept an invitation from a company that has invited you.</p><a href="/app/company" data-account-route="/app/company">Create company profile →</a></section>`, { role, path }));
    bindRoutes(root, onNavigate);
    bindMyCompanyInvitations(root, context, companyMembersPage);
    return;
  }
  const canManage = ["owner", "admin"].includes(loaded.membership?.role);
  const [{ data: members, error }, invitationsResult] = await Promise.all([
    supabase.rpc("list_company_members_secure", { p_company_id: loaded.company.id }),
    canManage ? supabase.rpc("list_company_invitations", { p_company_id: loaded.company.id }) : Promise.resolve({ data: [], error: null }),
  ]);
  const invitations = invitationsResult.data || [];
  const roleOptions = [["admin", "Company administrator"], ["hiring_manager", "Hiring manager"], ["recruiter", "Recruiter"], ["viewer", "Viewer"], ["billing", "Billing"], ["member", "Member"]];
  const inviteRoles = roleOptions.filter(([value]) => value !== "admin" || loaded.membership?.role === "owner");
  const memberRow = (member) => {
    const name = member.user_id === user.id ? `${escapeHtml(member.display_name || "You")} (you)` : escapeHtml(member.display_name || "Company member");
    const editable = canManage && !error && member.role !== "owner" && member.user_id !== user.id && member.status !== "removed";
    const controls = editable
      ? `<label>Role<select data-member-role>${roleOptions.map(([value, label]) => `<option value="${value}" ${member.role === value ? "selected" : ""}>${label}</option>`).join("")}</select></label><label>Status<select data-member-status>${["active", "suspended", "removed"].map((value) => `<option value="${value}" ${member.status === value ? "selected" : ""}>${MEMBER_STATUS_LABELS[value]}</option>`).join("")}</select></label><button type="button" data-member-save>Save access</button>`
      : `<span class="client-status">${escapeHtml(COMPANY_ROLE_LABELS[member.role] || "Member")}</span><small>${escapeHtml(member.status === "removed" ? "Removed · invite them again to bring them back" : MEMBER_STATUS_LABELS[member.status] || "Active")}</small>`;
    return `<article data-company-member="${escapeHtml(member.user_id)}"><div><strong>${name}</strong><small>Added ${escapeHtml(shortDate(member.created_at))}</small></div>${controls}</article>`;
  };
  const invitationRow = (invitation) => `<article data-company-invitation="${escapeHtml(invitation.id)}"><div><strong>${escapeHtml(invitation.email)}</strong><small>${escapeHtml(COMPANY_ROLE_LABELS[invitation.role] || "Member")} · invited by ${escapeHtml(invitation.invited_by_name)} on ${escapeHtml(shortDate(invitation.created_at))}${invitation.status === "pending" ? ` · expires ${escapeHtml(shortDate(invitation.expires_at))}` : ""}</small></div><span class="client-status">${escapeHtml(INVITATION_STATUS_LABELS[invitation.status] || "Pending")}</span>${invitation.status === "pending" ? '<button type="button" data-invitation-revoke>Cancel invitation</button>' : ""}</article>`;
  swapView(root, shell("Company members", "Delegated access", `
    ${invitationsForMe}
    ${error ? '<div class="pages-account-status error" role="alert">Company members could not be loaded.</div>' : ""}
    <section class="pages-account-panel"><span>${escapeHtml(loaded.company.name)}</span><h2>Team members and what they can do</h2><p>Hiring managers post tasks and decide on proposals. Recruiters find and invite talent. Viewers can see company activity but cannot change it.</p>
      <div class="client-member-list">${(members || []).map(memberRow).join("") || "<p>No team members yet.</p>"}</div>
      <p><a href="/app/company" data-account-route="/app/company">Edit company profile →</a></p>
    </section>
    ${canManage ? `<section class="pages-account-panel" aria-labelledby="company-invitations-title"><span>Invitations</span><h2 id="company-invitations-title">Pending invitations</h2>${invitationsResult.error ? '<div class="pages-account-status error" role="alert">Invitations could not be loaded.</div>' : invitations.length ? `<div class="client-member-list">${invitations.map(invitationRow).join("")}</div>` : "<p>No open invitations.</p>"}</section>
    <form id="company-member-invite" class="pages-account-panel pages-account-form"><span>Add a teammate</span><h2>Invite someone to your company</h2><p>They join only after they accept from their own GoWorkora client account. If they don’t have an account yet, the invitation waits for them when they sign up as a client with this email. Invitations expire after 14 days.</p><div class="pages-account-form-grid"><label>Email address<input type="email" name="email" autocomplete="off" maxlength="320" required></label><label>Company role<select name="member_role">${inviteRoles.map(([value, label]) => `<option value="${value}" ${value === "hiring_manager" ? "selected" : ""}>${label}</option>`).join("")}</select></label></div><button class="pages-account-button" type="submit">Send invitation</button></form>` : ""}`, { role, path }));
  bindRoutes(root, onNavigate);
  bindMyCompanyInvitations(root, context, companyMembersPage);
  root.querySelector("#company-member-invite")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    const email = String(form.get("email") || "").trim();
    button.disabled = true;
    status(root, "Sending invitation…");
    const { error: inviteError } = await supabase.rpc("invite_company_member", { p_company_id: loaded.company.id, p_email: email, p_role: String(form.get("member_role") || "viewer") });
    button.disabled = false;
    if (inviteError) {
      status(root, /valid email|too many invitations/i.test(inviteError.message || "") ? serverMessage(inviteError) : friendlyError(inviteError, "The invitation could not be sent. Please try again."), "error");
      return;
    }
    await companyMembersPage(context);
    status(root, `Invitation sent to ${email}. They’ll join once they accept it.`, "success");
  });
  root.querySelectorAll("[data-invitation-revoke]").forEach((button) => button.addEventListener("click", async () => {
    const row = button.closest("[data-company-invitation]");
    if (!(await confirmDialog({ title: "Cancel this invitation?", message: "The person will no longer be able to join with it. You can invite them again later.", confirmLabel: "Cancel invitation", cancelLabel: "Keep it" }))) return;
    button.disabled = true;
    const { error: revokeError } = await supabase.rpc("revoke_company_invitation", { p_invitation_id: row.dataset.companyInvitation });
    if (revokeError) {
      button.disabled = false;
      status(root, friendlyError(revokeError, "The invitation could not be cancelled."), "error");
      return;
    }
    await companyMembersPage(context);
    status(root, "Invitation cancelled.", "success");
  }));
  root.querySelectorAll("[data-member-save]").forEach((button) => button.addEventListener("click", async () => {
    const row = button.closest("[data-company-member]");
    button.disabled = true;
    status(root, "Updating company access…");
    const { error: updateError } = await supabase.rpc("update_company_member_access", { p_company_id: loaded.company.id, p_user_id: row.dataset.companyMember, p_role: row.querySelector("[data-member-role]").value, p_status: row.querySelector("[data-member-status]").value });
    button.disabled = false;
    if (updateError) {
      status(root, /new invitation/i.test(updateError.message || "") ? serverMessage(updateError) : friendlyError(updateError, "Company access could not be updated."), "error");
      return;
    }
    await companyMembersPage(context);
    status(root, "Company access updated.", "success");
  }));
}

function settingsOverview(context) {
  const { root, role, path, onNavigate } = context;
  const cards = [
    ["Account", "Your name, timezone, country and profile visibility, plus deactivation requests.", "/app/settings/account", "Edit account details"],
    role === "admin"
      ? null
      : ["Profile", role === "freelancer" ? "Your title, skills, rate, availability and portfolio." : "Your role, company details and hiring preferences.", "/app/profile/edit", "Edit profile"],
    ["Security", "Sign-in codes, signed-in devices and account protection.", "/app/settings/security", "Manage security"],
    ["Notifications", "Choose which emails GoWorkora sends you.", "/app/settings/notifications", "Choose emails"],
    role === "freelancer"
      ? ["Payouts", "Set up how released milestone payments reach your bank.", "/app/settings/payouts", "Payout settings"]
      : role === "client"
        ? ["Plan & billing", "Your plan (Free, Pro or Team), your billing country and how milestone payments are taken.", "/app/settings/billing", "Review plan & billing"]
        : ["Payments", "Platform payments are managed in the control centre.", "/app/admin/payments", "Open payments"],
    ["Privacy", "Who can see your profile and how much of your location is shown.", "/app/settings/privacy", "Set privacy"],
    role === "client"
      ? ["Contract templates", "Your legal details and the written agreements you send with offers.", "/app/settings/contracts", "Manage templates"]
      : role === "freelancer"
        ? ["Legal details", "Your legal name, business and tax details for written agreements. Never shown publicly.", "/app/settings/legal", "Add legal details"]
        : null,
    role === "client" ? ["Company", "Your company profile and the colleagues who can hire with you.", "/app/company", "Manage company"] : null,
    ["Support", "Ask the GoWorkora team for help and track your requests.", "/app/support", "Get support"],
  ].filter(Boolean);
  swapView(root, shell("Settings", "Account controls", `<section class="pages-account-grid">${cards.map(([title, description, href, action]) => `<a href="${href}" data-account-route="${href}"><strong>${title}</strong><span>${description}</span><small>${action} →</small></a>`).join("")}</section>${appearancePanel()}`, { role, path }));
  bindRoutes(root, onNavigate);
  mountAppearanceToggle(root);
}

// N-7: deactivation and deletion requests need a recent sign-in. Instead of
// asking the member to sign out and back in, the request panel re-verifies
// them in place (password, or a sign-in code sent by email) and then submits.
// Signing in again refreshes the session, which can redraw this page, so the
// outcome is kept here and shown by the next render.
let accountRequestNotice = null;

function reverifyMarkup(requestType) {
  return `<div class="pages-account-reverify" id="account-reverify" data-live-ignore data-request-type="${escapeHtml(requestType)}">
    <h3>Confirm it’s you</h3>
    <p>For your security, confirm your identity to submit the ${escapeHtml(requestType)} request. You stay signed in.</p>
    <form id="reverify-password-form" class="pages-account-form"><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button class="pages-account-button" type="submit">Confirm with password</button></form>
    <p class="pages-account-reverify-or">No password? <button type="button" id="reverify-send-code">Email me a sign-in code</button></p>
    <form id="reverify-code-form" class="pages-account-form" hidden><label>6-digit code from your email<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="pages-account-button" type="submit">Confirm code</button></form>
    <button type="button" id="reverify-cancel" class="pages-account-reverify-cancel">Cancel</button>
  </div>`;
}

async function accountSettingsPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  swapView(root, shell("Account settings", "Profile preferences", '<div class="pages-account-status">Loading account settings…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  const { data: profile, error } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  if (error || !profile) {
    status(root, "Your account details could not be loaded.", "error");
    return;
  }
  swapView(root, shell("Account settings", "Profile preferences", `
    <form id="pages-account-form" class="pages-account-panel pages-account-form">
      <p>Account status: <strong>${escapeHtml(ACCOUNT_STATUS_LABELS[profile.account_status] || "Unknown")}</strong></p>
      <div class="pages-account-form-grid">
        <label>Display name<input name="display_name" value="${escapeHtml(profile.display_name || profile.full_name || "")}" minlength="2" required autocomplete="name"></label>
        <label>Timezone<select name="timezone">${timezoneOptions(profile.timezone || "UTC")}</select></label>
        <label>Country<select name="country_code">${countryOptions(profile.country_code)}</select></label>
        ${visibilityField(profile.profile_visibility)}
      </div>
      <button class="pages-account-button" type="submit">Save account settings</button>
    </form>
    ${appearancePanel()}
    <section class="pages-account-panel pages-account-danger">
      <span>Account lifecycle</span><h2>Deactivate or request deletion</h2>
      <p>Our team reviews each request. Finish or close any active contracts first. Payment and contract records are kept where the law requires it.</p>
      <label>Reason <small>(optional)</small><textarea id="account-request-reason" maxlength="2000" rows="3"></textarea></label>
      <div class="pages-account-button-row"><button type="button" data-account-request="deactivation">Request deactivation</button><button type="button" data-account-request="deletion">Request deletion review</button></div>
    </section>`, { role, path }));
  bindRoutes(root, onNavigate);
  mountAppearanceToggle(root);
  if (accountRequestNotice && Date.now() - accountRequestNotice.at < 30_000) status(root, accountRequestNotice.message, accountRequestNotice.kind);
  accountRequestNotice = null;
  root.querySelector("#pages-account-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    const timezone = String(form.get("timezone") || "").trim() || "UTC";
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      status(root, "Choose a timezone from the list.", "error");
      return;
    }
    button.disabled = true;
    status(root, "Saving account settings…");
    const { error: saveError } = await supabase.from("profiles").update({
      display_name: String(form.get("display_name") || "").trim(),
      full_name: String(form.get("display_name") || "").trim(),
      timezone,
      country_code: String(form.get("country_code") || "").trim().toUpperCase() || null,
      profile_visibility: String(form.get("profile_visibility") || "marketplace"),
    }).eq("id", user.id);
    button.disabled = false;
    status(root, saveError ? friendlyError(saveError, "Your account settings could not be saved.") : "Account settings saved.", saveError ? "error" : "success");
  });
  root.querySelectorAll("[data-account-request]").forEach((button) => {
    button.addEventListener("click", async () => {
      const requestType = button.dataset.accountRequest;
      if (!await confirmDialog({
        title: `Submit an account ${requestType} request?`,
        message: "Existing financial and audit records will be retained.",
        confirmLabel: "Submit request",
        tone: "danger",
      })) return;
      button.disabled = true;
      const reason = root.querySelector("#account-request-reason").value.trim();
      const outcome = await submitAccountRequest(requestType, reason);
      button.disabled = false;
      if (outcome === "needs_verification") openReverify(requestType, reason);
    });
  });

  async function submitAccountRequest(requestType, reason) {
    const { error: requestError } = await supabase.rpc("request_account_change", { p_request_type: requestType, p_reason: reason });
    if (requestError && /recent authentication/i.test(String(requestError.message || ""))) {
      status(root, "Confirm it’s you to submit this request.", "info");
      return "needs_verification";
    }
    const notice = requestError
      ? { message: friendlyError(requestError, "The account request could not be submitted."), kind: "error" }
      : { message: `Your ${requestType} request was submitted for review.`, kind: "success" };
    // Kept briefly in case the fresh sign-in redraws this page.
    accountRequestNotice = { ...notice, at: Date.now() };
    status(root, notice.message, notice.kind);
    root.querySelector("#account-reverify")?.remove();
    return requestError ? "error" : "submitted";
  }

  function openReverify(requestType, reason) {
    root.querySelector("#account-reverify")?.remove();
    const panel = root.querySelector(".pages-account-danger");
    panel.insertAdjacentHTML("beforeend", reverifyMarkup(requestType));
    const box = panel.querySelector("#account-reverify");
    const email = user.email || "";
    const finish = async () => {
      // A fresh session now carries a recent sign-in; submit straight away.
      await submitAccountRequest(requestType, reason);
    };
    box.querySelector("#reverify-password-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = event.currentTarget.querySelector("button[type=submit]");
      submit.disabled = true;
      const password = String(new FormData(event.currentTarget).get("password") || "");
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      submit.disabled = false;
      if (signInError) { status(root, "That password did not work. Try again, or use an emailed sign-in code.", "error"); return; }
      await finish();
    });
    box.querySelector("#reverify-send-code").addEventListener("click", async (event) => {
      const send = event.currentTarget;
      send.disabled = true;
      const { error: sendError } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (sendError) { send.disabled = false; status(root, friendlyError(sendError, "The sign-in code could not be sent. Please wait a minute and try again."), "error"); return; }
      status(root, `We sent a 6-digit code to ${email}.`, "success");
      const codeForm = box.querySelector("#reverify-code-form");
      codeForm.hidden = false;
      codeForm.querySelector("input").focus();
      setTimeout(() => { send.disabled = false; }, 60_000);
    });
    box.querySelector("#reverify-code-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = event.currentTarget.querySelector("button[type=submit]");
      submit.disabled = true;
      const token = String(new FormData(event.currentTarget).get("code") || "").replace(/\D/g, "");
      const { error: verifyError } = await supabase.auth.verifyOtp({ email, token, type: "email" });
      submit.disabled = false;
      if (verifyError) { status(root, "That code did not work. Check the latest email and try again.", "error"); return; }
      await finish();
    });
    box.querySelector("#reverify-cancel").addEventListener("click", () => { box.remove(); status(root, ""); });
    box.querySelector("input[name=password]").focus();
  }
}

// Saving a password fires an Auth update that redraws the route, so the
// confirmation is kept here and shown by the next render.
let securityNotice = null;

function securityPage(context) {
  const { root, supabase, user, role, path, onNavigate, onSignOut } = context;
  swapView(root, shell("Security settings", "Account protection", `
    <section class="pages-account-panel"><h2>Email and session</h2>
      <dl class="pages-account-details"><div><dt>Email</dt><dd>${escapeHtml(user.email || "Unavailable")}</dd></div><div><dt>Email verified</dt><dd>${user.email_confirmed_at ? "Yes" : "No"}</dd></div><div><dt>Current session</dt><dd>Active on this browser</dd></div></dl>
      <div class="pages-account-button-row"><button type="button" id="send-access-code">Send a new sign-in code</button><button type="button" id="sign-out-this-device">Sign out of this device</button><button type="button" id="sign-out-everywhere">Sign out of all devices</button></div>
      <p>Signing out of all devices ends every active session for this account, including other browsers and phones.</p>
    </section>
    ${isViewingAs() ? "" : `<form id="password-form" class="pages-account-panel pages-account-form" novalidate><span>Optional</span><h2>Password</h2><p>You can always sign in with an emailed code. Add a password if you’d rather type one. Use at least ${PASSWORD_MIN_LENGTH} characters that you don’t use on any other site. Saving a password signs you out on your other devices.</p><input type="email" name="username" autocomplete="username" value="${escapeHtml(user.email || "")}" hidden><div class="pages-account-form-grid"><label>New password<input type="password" name="password" autocomplete="new-password" minlength="${PASSWORD_MIN_LENGTH}" maxlength="72" required></label><label>Repeat new password<input type="password" name="confirm" autocomplete="new-password" minlength="${PASSWORD_MIN_LENGTH}" maxlength="72" required></label></div><label id="password-code-field" hidden>Code from your email<input name="nonce" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label><button class="pages-account-button" type="submit">Save password</button></form>`}
    <section class="pages-account-panel"><h2>How your account is protected</h2><p>You sign in with a one-time code sent to your verified email address, or with a password if you’ve set one. Forgot your password? Sign in with an emailed code and set a new one here. Authenticator-app verification is currently required for administrator accounts only.</p><a href="/help/account-security" data-account-route="/help/account-security">Read account security tips →</a></section>`, { role, path }));
  bindRoutes(root, onNavigate);
  if (securityNotice && Date.now() - securityNotice.at < 15000) status(root, securityNotice.message, securityNotice.kind);
  securityNotice = null;
  root.querySelector("#send-access-code").addEventListener("click", async () => {
    status(root, "Sending a sign-in code…");
    await supabase.auth.signInWithOtp({ email: user.email, options: { shouldCreateUser: false } });
    status(root, `A new sign-in code is on its way to ${user.email || "your email address"}.`, "success");
  });
  root.querySelector("#password-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const button = formElement.querySelector("button[type=submit]");
    const codeField = formElement.querySelector("#password-code-field");
    button.disabled = true;
    status(root, "Saving your password…");
    const result = await setAccountPassword(supabase.auth, {
      password: form.get("password"),
      confirm: form.get("confirm"),
      email: user.email,
      nonce: codeField.hidden ? "" : form.get("nonce"),
    });
    if (!result.ok && result.error.kind === "reauthentication_needed") {
      const sent = await requestReauthenticationCode(supabase.auth);
      button.disabled = false;
      if (!sent.ok) {
        status(root, sent.error.message, "error");
        return;
      }
      codeField.hidden = false;
      codeField.querySelector("input").focus();
      status(root, `For your security, enter the 6-digit code we just emailed to ${user.email || "you"}, then save again.`);
      return;
    }
    button.disabled = false;
    if (!result.ok) {
      if (result.error.kind === "invalid_code") {
        codeField.hidden = true;
        codeField.querySelector("input").value = "";
      }
      status(root, result.error.message, "error");
      return;
    }
    securityNotice = { message: "Password saved. You can now sign in with your email and this password, or keep using emailed codes.", kind: "success", at: Date.now() };
    const saved = securityNotice;
    formElement.reset();
    codeField.hidden = true;
    // A new password should lock out anyone holding an older session.
    await supabase.auth.signOut({ scope: "others" });
    status(root, saved.message, saved.kind);
  });
  root.querySelector("#sign-out-this-device").addEventListener("click", () => void onSignOut({ scope: "local" }));
  root.querySelector("#sign-out-everywhere").addEventListener("click", async () => {
    const confirmed = await confirmDialog({
      title: "Sign out of all devices?",
      message: "This ends every GoWorkora session for this account, including this browser. You will need to sign in again everywhere.",
      confirmLabel: "Sign out everywhere",
      tone: "danger",
    });
    if (confirmed) void onSignOut({ scope: "global" });
  });
}

async function notificationPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  swapView(root, shell("Notification settings", "Communication preferences", '<div class="pages-account-status">Loading notification preferences…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  const { data, error } = await supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle();
  if (error) {
    status(root, "Notification preferences could not be loaded.", "error");
    return;
  }
  const preferences = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...(data || {}) };
  const fields = [
    ["email_new_jobs", "New tasks", "Tasks that match your skills and categories"],
    ["email_proposals", "Proposals", role === "client" ? "New proposals on your tasks and changes to them" : "When a client views, shortlists or responds to your proposal"],
    ["email_invitations", "Invitations", role === "client" ? "When a freelancer responds to your invitation" : "When a client invites you to apply"],
    ["email_messages", "Messages", "New messages, grouped so you are not emailed for every one"],
    ["email_contracts", "Contracts", "Offers, new contracts, pauses and completion"],
    ["email_milestones", "Milestones", "Funding, submitted work, revisions and approvals"],
    ["email_reviews", "Reviews", "Reminders to review a completed contract"],
    ["email_product_announcements", "Product news", "Occasional updates about new GoWorkora features"],
  ];
  if (role === "client") {
    fields.unshift(["email_briefing", "Monday briefing", "Ora's weekly summary every Monday morning: work done, money moved and what needs you"]);
    fields.push(["email_managed_services", "Managed services", "Updates about GoWorkora managed teams"]);
  }
  swapView(root, shell("Notification settings", "Communication preferences", `
    <form id="notification-form" class="pages-account-panel pages-notification-form">
      ${fields.map(([name, title, description]) => `<label><span><strong>${title}</strong><small>${description}</small></span><input type="checkbox" name="${name}" ${preferences[name] ? "checked" : ""}></label>`).join("")}
      <p>Emails about your account security, payments and disputes are always sent.</p>
      <button class="pages-account-button" type="submit">Save notification settings</button>
    </form>`, { role, path }));
  bindRoutes(root, onNavigate);
  root.querySelector("#notification-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = { user_id: user.id, email_enabled: true };
    fields.forEach(([name]) => { payload[name] = form.has(name); });
    status(root, "Saving your email choices…");
    const { error: saveError } = await supabase.from("notification_preferences").upsert(payload, { onConflict: "user_id" });
    status(root, saveError ? friendlyError(saveError, "Notification settings could not be saved.") : "Notification settings saved.", saveError ? "error" : "success");
  });
}

async function privacySettingsPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  swapView(root, shell("Privacy settings", "Marketplace visibility", '<div class="pages-account-status">Loading privacy controls…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  const { data: profile, error } = await supabase.from("profiles")
    .select("profile_visibility,location_visibility,country_code,region,privacy_accepted_at")
    .eq("id", user.id)
    .maybeSingle();
  if (error || !profile) {
    status(root, "Your privacy controls could not be loaded.", "error");
    return;
  }
  const marketplaceCopy = role === "freelancer"
    ? "Marketplace visibility allows eligible clients to discover your completed professional profile."
    : role === "client"
      ? "Marketplace visibility controls the public-facing account summary; private tasks, proposals and company notes remain protected."
      : "Administrator account details are not published as marketplace profiles.";
  swapView(root, shell("Privacy settings", "Marketplace visibility", `
    <form id="privacy-settings-form" class="pages-account-panel pages-account-form">
      <h2>Profile discovery</h2>
      <p>${escapeHtml(marketplaceCopy)}</p>
      <div class="pages-account-form-grid">
        ${visibilityField(profile.profile_visibility)}
        <label>Location detail<select name="location_visibility">
          <option value="country" ${profile.location_visibility === "country" ? "selected" : ""}>Show country</option>
          <option value="region" ${profile.location_visibility === "region" ? "selected" : ""}>Show region only</option>
          <option value="hidden" ${profile.location_visibility === "hidden" ? "selected" : ""}>Hide location</option>
        </select></label>
      </div>
      <p class="pages-account-privacy-note">Email, phone, exact address, authentication details, payment information, private proposals, messages and client notes are never added to the public profile.</p>
      <button class="pages-account-button" type="submit">Save privacy settings</button>
    </form>
    <section class="pages-account-panel">
      <h2>Privacy acknowledgement</h2>
      <dl class="pages-account-details"><div><dt>Privacy policy</dt><dd>${profile.privacy_accepted_at ? "Acknowledged" : "Required during onboarding"}</dd></div><div><dt>Published location</dt><dd>${profile.location_visibility === "hidden" ? "Hidden" : escapeHtml(profile.location_visibility === "region" ? profile.region || "Region not set" : profile.country_code || "Country not set")}</dd></div></dl>
      <a href="/privacy" data-account-route="/privacy">Read the GoWorkora Privacy Policy →</a>
    </section>`, { role, path }));
  bindRoutes(root, onNavigate);
  root.querySelector("#privacy-settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    status(root, "Saving privacy settings…");
    const { error: saveError } = await supabase.from("profiles").update({
      profile_visibility: String(form.get("profile_visibility") || "private"),
      location_visibility: String(form.get("location_visibility") || "hidden"),
    }).eq("id", user.id);
    button.disabled = false;
    status(root, saveError ? friendlyError(saveError, "Privacy settings could not be saved.") : "Privacy settings saved.", saveError ? "error" : "success");
  });
}

async function billingPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  const client = role === "client";
  if (role === "admin") {
    swapView(root, shell("Billing settings", "Account controls", '<section class="pages-account-panel"><h2>No billing on administrator accounts</h2><p>Administrator accounts do not pay or receive money. Review escrow funding, releases and refunds in the control centre.</p><a href="/app/admin/payments" data-account-route="/app/admin/payments">Open platform payments →</a></section>', { role, path }));
    bindRoutes(root, onNavigate);
    return;
  }
  const title = client ? "Plan & billing" : "Payout settings";
  const eyebrow = client ? "Your plan and how you pay" : "How you get paid";
  swapView(root, shell(title, eyebrow, '<div class="pages-account-status">Loading…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  // Clients see Free / Pro / Team, freelancers Free / Freelancer Pro; never in an administrator's read-only view.
  const withPlan = (client || role === "freelancer") && !isViewingAs();
  const [response, payCopy, planData, heldResponse, summaryResponse] = await Promise.all([
    client
      ? supabase.from("client_profiles").select("preferred_currency, billing_country").eq("user_id", user.id).maybeSingle()
      : supabase.from("stripe_connected_accounts").select("account_status, charges_enabled, payouts_enabled, details_submitted, requirements_currently_due, requirements_past_due, disabled_reason, transfers_capability").eq("user_id", user.id).maybeSingle(),
    loadPaymentMode(supabase),
    withPlan ? loadPlanData(supabase) : Promise.resolve(null),
    // What is already waiting for a freelancer, so unfinished payout setup has a reason to finish.
    client ? Promise.resolve(null) : supabase.from("milestones").select("amount_minor,currency,contracts!inner(freelancer_user_id)").eq("contracts.freelancer_user_id", user.id).eq("funding_source", "verified").in("status", ["funded", "in_progress", "submitted", "revision_requested", "approved"]),
    client ? Promise.resolve(null) : supabase.rpc("freelancer_financial_summary"),
  ]);
  const data = response.data;
  const modeRow = payCopy.testMode ? '<div><dt>Payment mode</dt><dd>Test mode — no real money moves</dd></div>' : "";
  let body;
  if (client) {
    body = `<section class="pages-account-panel"><h2>Billing details</h2><dl class="pages-account-details"><div><dt>Billing country</dt><dd>${escapeHtml(countryName(data?.billing_country) || "Not set")}</dd></div><div><dt>Preferred currency</dt><dd>${escapeHtml(data?.preferred_currency || "USD")}</dd></div><div><dt>How you pay</dt><dd>You fund each milestone into escrow through secure Stripe checkout. GoWorkora never stores your card details.</dd></div>${modeRow}</dl><div class="pages-account-button-row"><a href="/app/company" data-account-route="/app/company">Change billing country or currency</a><a href="/app/payments" data-account-route="/app/payments">View milestone payments</a></div></section>`;
  } else {
    const due = [...(data?.requirements_past_due || []), ...(data?.requirements_currently_due || [])].length;
    const ready = Boolean(data?.payouts_enabled && (data?.transfers_capability ? data.transfers_capability === "active" : true));
    const state = !data
      ? ["Not connected", "Connect a payout account so released milestone payments can reach your bank."]
      : ready
        ? ["Ready for payouts", "Released milestone payments are transferred to your payout account. Stripe pays out to your bank on its usual schedule."]
        : data.details_submitted
          ? ["Being reviewed by Stripe", "Stripe is checking the details you submitted. Payouts start as soon as the review is complete."]
          : ["Setup not finished", "Finish your payout setup with Stripe so released payments can reach you."];
    const action = ready
      ? '<a class="pages-account-button" href="/app/earnings" data-account-route="/app/earnings">View earnings and payouts →</a>'
      : `<button class="pages-account-button" type="button" id="payout-setup">${!data ? "Set up payouts with Stripe" : "Finish payout setup with Stripe"}</button>`;
    const held = heldResponse?.error ? "" : moneyByCurrency(heldResponse?.data || [], "amount_minor");
    const releasedWaiting = summaryResponse?.error ? "" : moneyByCurrency((summaryResponse?.data || []).filter((row) => Number(row.pending_minor) > 0), "pending_minor");
    const waiting = !ready && (held || releasedWaiting)
      ? `<div class="pages-account-payout-waiting" role="status"><strong>Money is waiting for you</strong>${held ? `<p><b>${escapeHtml(held)}</b> is held in escrow on your active milestones.</p>` : ""}${releasedWaiting ? `<p><b>${escapeHtml(releasedWaiting)}</b> has been released by clients and is waiting for your payout account.</p>` : ""}<p>Finish payout setup so it can reach your bank as soon as it is released.</p></div>`
      : "";
    body = `${waiting}<section class="pages-account-panel"><h2>Payout account</h2><dl class="pages-account-details"><div><dt>Status</dt><dd>${escapeHtml(state[0])}</dd></div><div><dt>Details submitted</dt><dd>${data?.details_submitted ? "Yes" : "Not yet"}</dd></div><div><dt>Payouts</dt><dd>${ready ? "Enabled" : "Not enabled yet"}</dd></div>${due ? `<div><dt>Stripe needs</dt><dd>${due} more detail${due === 1 ? "" : "s"}</dd></div>` : ""}${modeRow}</dl><p>${escapeHtml(state[1])}</p><p>GoWorkora pays freelancers through Stripe Connect. Stripe checks your identity and keeps your bank details; GoWorkora never stores them. Released milestone payments stay safely in escrow until your payout account is ready.</p><div class="pages-account-button-row">${action}${ready ? "" : '<a href="/help/earnings-and-payments" data-account-route="/help/earnings-and-payments">How getting paid works</a>'}</div></section>`;
  }
  const showPlan = Boolean(planData) && planData.entitlement?.source !== "not_client";
  if (planData) planData.audience = client ? "client" : "freelancer";
  const plan = showPlan ? planSectionMarkup({ audience: planData.audience, entitlement: planData.entitlement, plans: planData.plans, error: planData.entitlement ? "" : "Your plan couldn’t be loaded. Refresh the page to try again." }) : "";
  swapView(root, shell(title, eyebrow, `${response.error ? `<div class="pages-account-status error" role="alert">${client ? "Your billing details" : "Your payout account status"} could not be loaded. Please refresh the page.</div>` : ""}${plan}${body}`, { role, path }));
  bindRoutes(root, onNavigate);
  if (showPlan) bindPlanSection(context, planData);
  root.querySelector("#payout-setup")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    status(root, "Opening secure payout setup with Stripe…");
    let result;
    try {
      result = await supabase.functions.invoke("stripe-connect-account", { body: { refresh: true } });
    } catch (error) {
      result = { error };
    }
    const onboardingUrl = safeStripeNavigationUrl(result?.data?.onboardingUrl);
    if (!result?.error && onboardingUrl) {
      location.assign(onboardingUrl);
      return;
    }
    button.disabled = false;
    if (!result?.error && result?.data) {
      await billingPage(context);
      status(root, "Your payout account is up to date.", "success");
      return;
    }
    status(root, "Payout setup with Stripe isn’t available yet. Your released payments stay safely in escrow, and we’ll let you know as soon as you can connect your bank.", "error");
  });
}

const PLAN_COLUMNS = "plan_code,name,monthly_price_minor,yearly_price_minor,seats,ora_monthly_messages,ai_enabled,sort_order";

async function loadPlanData(supabase) {
  const [entitlement, plans] = await Promise.all([
    supabase.rpc("my_ai_entitlement"),
    supabase.from("subscription_plans").select(PLAN_COLUMNS).order("sort_order"),
  ]);
  return { entitlement: entitlement.error ? null : entitlement.data, plans: plans.error ? [] : plans.data || [] };
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The plan section: Monthly / Yearly, checkout for Pro or Team, the Stripe
// billing portal for payers, and the return from Stripe checkout. The
// subscription row is written by the webhook a few seconds after checkout,
// so a successful return polls the entitlement until the plan shows up.
function bindPlanSection(context, planData) {
  const { root, supabase, search = "" } = context;
  let interval = "month";
  let entitlement = planData.entitlement;
  const message = (text, kind = "info") => {
    const target = root.querySelector("#plan-message");
    if (target) target.innerHTML = text ? `<p class="gw-plan-alert" data-kind="${kind}" role="${kind === "error" ? "alert" : "status"}">${escapeHtml(text)}</p>` : "";
  };
  const setBusy = (busy) => root.querySelectorAll("#plan-section [data-plan-checkout],#plan-section [data-plan-portal]").forEach((button) => { button.disabled = busy; });
  const openCheckout = async (plan) => {
    const body = checkoutPayload(plan, interval);
    if (!body) return;
    setBusy(true);
    message("Opening secure checkout with Stripe…");
    let result;
    try { result = await supabase.functions.invoke("stripe-subscription-checkout", { body }); } catch (error) { result = { error }; }
    const url = safeStripeNavigationUrl(result?.data?.checkoutUrl);
    if (!result?.error && url) { location.assign(url); return; }
    setBusy(false);
    message((await functionError(result?.error, "Checkout couldn’t be opened right now. Try again in a moment.")).message, "error");
  };
  const openPortal = async () => {
    setBusy(true);
    message("Opening billing management with Stripe…");
    let result;
    try { result = await supabase.functions.invoke("stripe-billing-portal", { body: {} }); } catch (error) { result = { error }; }
    const url = safeStripeNavigationUrl(result?.data?.portalUrl);
    if (!result?.error && url) { location.assign(url); return; }
    setBusy(false);
    message((await functionError(result?.error, "Billing management isn’t available right now. Try again later.")).message, "error");
  };
  const bindCards = () => {
    root.querySelectorAll("#plan-section [data-plan-interval]").forEach((button) => button.addEventListener("click", () => {
      interval = button.dataset.planInterval === "year" ? "year" : "month";
      const cards = root.querySelector("#plan-cards");
      if (!cards) return;
      cards.innerHTML = planCardsMarkup(planData.plans, { interval, entitlement, audience: planData.audience });
      bindCards();
      cards.querySelector(`[data-plan-interval="${interval}"]`)?.focus();
    }));
    root.querySelectorAll("#plan-cards [data-plan-checkout]").forEach((button) => button.addEventListener("click", () => void openCheckout(button.dataset.planCheckout)));
    root.querySelectorAll("#plan-cards [data-plan-portal]").forEach((button) => button.addEventListener("click", () => void openPortal()));
  };
  const bindAll = () => {
    root.querySelector("#plan-section .gw-plan-current [data-plan-portal]")?.addEventListener("click", () => void openPortal());
    bindCards();
  };
  const redraw = () => {
    const section = root.querySelector("#plan-section");
    if (!section) return;
    section.outerHTML = planSectionMarkup({ entitlement, plans: planData.plans, interval });
    bindAll();
  };
  bindAll();

  const returned = new URLSearchParams(search).get("subscription");
  if (returned !== "success" && returned !== "cancelled") return;
  // Drop the flag so a refresh doesn't repeat the message.
  try { history.replaceState(history.state, "", BILLING_PATH); } catch { /* the message still shows */ }
  if (returned === "cancelled") { message("Checkout was cancelled. Nothing was charged."); return; }
  if (hasActiveSubscription(entitlement)) { message(`Your ${planName(entitlement.subscription.plan)} plan is active. Every AI feature is on.`, "success"); return; }
  void (async () => {
    const section = root.querySelector("#plan-section");
    message("Activating your plan…");
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await wait(2000);
      if (!section.isConnected) return;
      const { data, error } = await supabase.rpc("my_ai_entitlement");
      if (!section.isConnected) return;
      if (!error && hasActiveSubscription(data)) {
        entitlement = data;
        redraw();
        message(`Your ${planName(data.subscription.plan)} plan is active. Every AI feature is on.`, "success");
        return;
      }
    }
    message("Your payment went through. Your plan can take a minute to switch on; refresh this page shortly.");
  })();
}

async function supportPage(context) {
  const { root, supabase, user, role, path, onNavigate } = context;
  swapView(root, shell("Account support", "Authenticated support", '<div class="pages-account-status">Loading support requests…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  // Each request is a conversation: the member's request, GoWorkora's
  // replies and the member's answers (F-3).
  const loadRequests = async () => {
    const { data, error: loadError } = await supabase.rpc("my_support_requests", { p_limit: 20 });
    const rows = Array.isArray(data) ? data : [];
    // Signed links download under the member's original file name (N-3).
    const links = new Map();
    await Promise.all(rows.filter((row) => row.attachment_path).map(async (row) => {
      const { data: signed } = await supabase.storage.from("support-attachments")
        .createSignedUrl(row.attachment_path, 600, { download: attachmentDisplayName(row) });
      if (signed?.signedUrl) links.set(row.attachment_path, signed.signedUrl);
    }));
    return { data: rows, links, error: loadError };
  };
  const openIds = () => new Set([...root.querySelectorAll(".pages-support-request[open]")].map((item) => item.dataset.requestId));
  const requestsMarkup = (requests, links = new Map(), open = new Set()) => supportRequestsMarkup(requests, { escapeHtml, links, openIds: open });
  const bindReplies = () => {
    root.querySelectorAll("[data-support-reply]").forEach((formElement) => formElement.addEventListener("submit", async (event) => {
      event.preventDefault();
      const message = String(new FormData(formElement).get("message") || "").trim();
      const button = formElement.querySelector("button[type=submit]");
      button.disabled = true;
      const { error: replyError } = await supabase.rpc("reply_to_support_request", { p_request_id: formElement.dataset.supportReply, p_message: message });
      button.disabled = false;
      if (replyError) { status(root, friendlyError(replyError, "Your reply could not be sent."), "error"); return; }
      formElement.reset();
      status(root, "Reply sent. GoWorkora support has been notified.", "success");
      await refreshList();
    }));
  };
  const refreshList = async ({ openNewest = false } = {}) => {
    const keepOpen = openIds();
    const refreshed = await loadRequests();
    // A request the member just sent opens so they can see it and its file.
    if (openNewest && refreshed.data?.[0]?.id) keepOpen.add(refreshed.data[0].id);
    const list = root.querySelector("#support-requests");
    if (list && !refreshed.error) { list.innerHTML = requestsMarkup(refreshed.data, refreshed.links, keepOpen); bindReplies(); }
  };
  const { data: requests, links, error } = await loadRequests();
  swapView(root, shell("Account support", "Authenticated support", `
    ${error ? '<div class="pages-account-status error" role="alert">Existing support requests could not be loaded.</div>' : ""}
    <section class="pages-account-panel" id="support-requests" aria-live="polite">${requestsMarkup(requests, links)}</section>
    <form id="support-form" class="pages-account-panel pages-account-form">
      <h2>New support request</h2>
      <div class="pages-account-form-grid"><label>Category<select name="category"><option value="account">Account</option><option value="job">Task</option><option value="proposal">Proposal</option><option value="contract">Contract</option><option value="payment">Payment</option><option value="safety">Safety</option><option value="technical">Technical</option><option value="other">Other</option></select></label><label>Related reference <small>(optional)</small><input name="related_reference" maxlength="180"></label></div>
      <label>Subject<input name="subject" minlength="5" maxlength="180" required></label>
      <label>Details<textarea name="description" minlength="20" maxlength="10000" rows="6" required></textarea></label>
      <label>Attachment <small>(optional: PDF, TXT, JPG, PNG or WebP; up to 10 MB)</small><input name="attachment" type="file" accept=".pdf,.txt,.jpg,.jpeg,.png,.webp"></label>
      <button class="pages-account-button" type="submit">Submit support request</button>
    </form>`, { role, path }));
  bindRoutes(root, onNavigate);
  bindReplies();
  root.querySelector("#support-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get("attachment");
    let attachmentPath = null;
    const button = formElement.querySelector("button[type=submit]");
    button.disabled = true;
    status(root, "Submitting your support request…");
    if (file instanceof File && file.size) {
      if (file.size > 10 * 1024 * 1024) {
        status(root, "The attachment must be no larger than 10 MB.", "error");
        button.disabled = false;
        return;
      }
      const extension = file.name.split(".").pop()?.toLowerCase() || "";
      if (!SUPPORT_ATTACHMENT_TYPES.has(extension) || SUPPORT_ATTACHMENT_TYPES.get(extension) !== file.type) {
        status(root, "Choose a valid PDF, TXT, JPG, PNG or WebP attachment.", "error");
        button.disabled = false;
        return;
      }
      attachmentPath = `${user.id}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from("support-attachments").upload(attachmentPath, file, { upsert: false, contentType: file.type });
      if (uploadError) {
        status(root, friendlyError(uploadError, "The attachment could not be uploaded."), "error");
        button.disabled = false;
        return;
      }
    }
    const relatedReference = String(form.get("related_reference") || "").trim();
    const { data, error: requestError } = await supabase.from("support_requests").insert({
      user_id: user.id,
      category: String(form.get("category") || "other"),
      subject: String(form.get("subject") || "").trim(),
      description: String(form.get("description") || "").trim(),
      related_reference: relatedReference || null,
      attachment_path: attachmentPath,
      attachment_name: attachmentPath ? safeSupportFileName(file.name) : null,
    }).select("reference_code").single();
    if (requestError && attachmentPath) await supabase.storage.from("support-attachments").remove([attachmentPath]);
    button.disabled = false;
    status(root, requestError ? friendlyError(requestError, "The support request could not be submitted.") : `Support request ${data.reference_code} was submitted.`, requestError ? "error" : "success");
    if (!requestError) {
      formElement.reset();
      // Show the new request straight away (M-8).
      await refreshList({ openNewest: true });
    }
  });
}

// What a member sees when they cannot use the marketplace: suspended by the
// team, deactivated at their request, or locked by a restriction.
export function restrictedAccountCopy(accountStatus, lockEndsAt = null) {
  // Someone in good standing can still land here from an old link or email.
  if (accountStatus === "active") {
    return { title: "Your account is in good standing.", status: "Active", body: "Nothing is restricted on your account. You can use GoWorkora as normal.", active: true };
  }
  if (accountStatus === "deactivated") {
    return { title: "Your account is deactivated.", status: "Deactivated", body: "You asked us to close this account, so marketplace actions are switched off. Contact GoWorkora support if you want to use it again." };
  }
  if (accountStatus === "locked") {
    const until = lockEndsAt ? new Date(lockEndsAt).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "";
    return { title: "Your account is temporarily locked.", status: until ? `Locked until ${until}` : "Locked", body: "GoWorkora has paused access to this account while we look into it. You were notified by email. Contact GoWorkora support if you have questions." };
  }
  return { title: "Your account is currently restricted.", status: ACCOUNT_STATUS_LABELS[accountStatus] || "Restricted", body: "You can’t post, apply, message or move money while this restriction is in place. If you have contracts in progress, contact support and we will help you finish or close them." };
}

function restrictedPage(context) {
  const { root, role, path, accountStatus, lockEndsAt, onNavigate, onSignOut } = context;
  const copy = restrictedAccountCopy(accountStatus, lockEndsAt);
  swapView(root, shell(copy.title, "Restricted account", `
    <section class="pages-account-panel"><p>Account status: <strong>${escapeHtml(copy.status)}</strong></p><p>${escapeHtml(copy.body)}</p><div class="pages-account-button-row">${copy.active ? `<a href="${roleDashboard(role)}" data-account-route="${roleDashboard(role)}">Go to my dashboard</a>` : `<a href="/app/support" data-account-route="/app/support">Contact support</a><button id="restricted-signout" type="button">Sign out</button>`}</div></section>`, { role, path }));
  bindRoutes(root, onNavigate);
  root.querySelector("#restricted-signout")?.addEventListener("click", () => void onSignOut());
}

function accessDeniedPage(context) {
  const { root, role, path, onNavigate } = context;
  swapView(root, shell("You don’t have access to this page.", "Access denied", `<section class="pages-account-panel"><p>This page belongs to another account type, or to a task, contract or conversation you are not part of. If someone sent you this link, ask them to invite you. If you think you should have access, contact support.</p><div class="pages-account-button-row"><a class="primary" href="${roleDashboard(role)}" data-account-route="${roleDashboard(role)}">Go to my dashboard</a><a href="/app/support" data-account-route="/app/support">Contact support</a></div></section>`, { role, path }));
  bindRoutes(root, onNavigate);
}

export async function renderAccountPage(context) {
  const { path } = context;
  if (path === "/app/client" || path === "/app/freelancer") return dashboardPage(context);
  if (path === "/app/sparks") return gosparkPage(context);
  if (path === "/app/company") return companyPage(context);
  if (path === "/app/company/members") return companyMembersPage(context);
  if (path === "/app/settings") return settingsOverview(context);
  if (path === "/app/settings/account" || (path === "/app/profile" && context.role === "admin")) return accountSettingsPage(context);
  if (path === "/app/settings/security") return securityPage(context);
  if (path === "/app/settings/notifications") return notificationPage(context);
  if (path === "/app/settings/privacy") return privacySettingsPage(context);
  if (path === "/app/settings/billing" || path === "/app/settings/payouts") return billingPage(context);
  if (path === "/app/settings/contracts" && context.role === "client") return renderContractSettingsPage(context, { shell, bindRoutes, status });
  if (path === "/app/settings/legal" && context.role === "freelancer") return renderFreelancerLegalPage(context, { shell, bindRoutes, status });
  if (["/app/reports", "/app/reports/transactions", "/app/reports/invoices", "/app/timesheet"].includes(path)) {
    if (context.role === "client" && path !== "/app/timesheet") {
      return renderClientWorkspacePage(context, shell, bindRoutes);
    }
    return renderFreelancerWorkspacePage({ ...context, shell, bindRoutes });
  }
  if (path === "/app/briefing") return renderBriefingPage(context, { shell, bindRoutes });
  if (path === "/app/support") return supportPage(context);
  if (path === "/app/restricted") return restrictedPage(context);
  if (path === "/app/access-denied") return accessDeniedPage(context);
  return false;
}
