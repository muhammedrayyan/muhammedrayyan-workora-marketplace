import { safePublicDisplayName, safePublicProfessionalTitle } from "../../shared/public-privacy.js?v=20260811";
import { ESCROW_HELD_STATUSES, clientEscrowSummary, moneyWithCurrency } from "../payments/workflow.js?v=fl-pages-20261129";
import { briefingCardMarkup, loadLatestBriefing } from "../briefing/experience.js?v=fl-pages-20261129";
import {
  clientCanManageJobs,
  clientCanRecruit,
} from "../../shared/client-access.js?v=20260823";
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

export { ESCROW_HELD_STATUSES, clientEscrowSummary, moneyWithCurrency };

const CLIENT_TRANSACTION_PAGE_SIZE = 40;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeMessage(error, fallback) {
  const message = String(error?.message ?? error ?? "").toLowerCase();
  if (message.includes("row-level security") || message.includes("permission")) return "Your company role does not permit this action.";
  if (message.includes("network") || message.includes("fetch")) return "Check your connection and try again.";
  return fallback;
}

function formatMoney(amountMinor, currency = "USD") {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency || "USD",
    maximumFractionDigits: 2,
  }).format(Number(amountMinor || 0) / 100);
}

function humanStatus(value) {
  const text = String(value || "unknown").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const TRANSACTION_LABELS = {
  funding: "Milestone funded",
  release: "Payment released",
  refund: "Refund",
  fee: "Platform fee",
  adjustment: "Adjustment",
};

function transactionLabel(type) {
  return TRANSACTION_LABELS[type] || humanStatus(type);
}


function formatDate(value, fallback = "Not available") {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? fallback : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

function downloadFile(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function csvCell(value) {
  const safe = String(value ?? "").replaceAll('"', '""');
  return `"${safe.startsWith("=") || safe.startsWith("+") || safe.startsWith("-") || safe.startsWith("@") ? `'${safe}` : safe}"`;
}

export function buildClientTransactionCsv(transactions, contracts = []) {
  const contractMap = new Map(contracts.map((contract) => [contract.id, contract.title]));
  const header = ["Date", "Contract", "Type", "Status", "Amount", "Currency", "Reference"];
  return [header, ...transactions.map((transaction) => [
    transaction.processed_at || transaction.created_at,
    contractMap.get(transaction.contract_id) || "Contract unavailable",
    transaction.transaction_type,
    transaction.status,
    (Number(transaction.amount_minor || 0) / 100).toFixed(2),
    transaction.currency,
    transaction.provider_reference || transaction.id,
  ])].map((row) => row.map(csvCell).join(",")).join("\n");
}

// The client pays fundings; a refund is paid back to the client, so its payer is the freelancer side.
export function clientTransactionFilter(userId) {
  return `payer_user_id.eq.${userId},and(payee_user_id.eq.${userId},transaction_type.eq.refund)`;
}

export function summarizeClientSpend(transactions = []) {
  const totals = new Map();
  transactions
    .filter((transaction) => transaction.status === "succeeded")
    .forEach((transaction) => {
      const currency = transaction.currency || "USD";
      const direction = transaction.transaction_type === "refund" ? -1 : 1;
      // A release pays out money the client already funded, so counting it again would double the spend.
      if (!["funding", "refund"].includes(transaction.transaction_type)) return;
      totals.set(currency, (totals.get(currency) || 0) + direction * Number(transaction.amount_minor || 0));
    });
  return [...totals.entries()].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}

/**
 * The client's to-do list, most urgent first: money and delivered work, then
 * new proposals, drafts and unread messages. Each item has a direct link.
 */
export function clientNextActions(data, limit = 6) {
  const items = [];
  const contractTitle = new Map((data.contracts || []).map((contract) => [contract.id, contract.title]));
  for (const milestone of data.milestones || []) {
    const where = contractTitle.get(milestone.contract_id) || "your contract";
    const href = `/app/contracts/${milestone.contract_id}`;
    if (milestone.status === "submitted") items.push({ rank: 0, kind: "approve", title: `Review delivered work: ${milestone.title}`, detail: `${where} · ${moneyWithCurrency(milestone.amount_minor, milestone.currency)} waits in escrow until you approve`, href, label: "Review delivery" });
    else if (milestone.status === "approved") items.push({ rank: 1, kind: "release", title: `Release payment: ${milestone.title}`, detail: `${where} · you approved this work`, href: "/app/payments", label: "Release payment" });
    else if (milestone.status === "awaiting_funding") items.push({ rank: 2, kind: "fund", title: `Fund milestone: ${milestone.title}`, detail: `${where} · ${moneyWithCurrency(milestone.amount_minor, milestone.currency)} into escrow so work can start`, href, label: "Fund milestone" });
  }
  if (data.canManageJobs !== false) {
    const fresh = new Map();
    for (const proposal of data.proposals || []) if (["submitted", "viewed"].includes(proposal.status)) fresh.set(proposal.job_id, (fresh.get(proposal.job_id) || 0) + 1);
    for (const job of data.jobs || []) {
      const count = fresh.get(job.id);
      if (count) items.push({ rank: 3, kind: "proposals", title: `${count} new proposal${count === 1 ? "" : "s"}: ${job.title}`, detail: "Read, shortlist or decline", href: `/app/jobs/${job.slug}/proposals`, label: count === 1 ? "Review proposal" : "Review proposals" });
    }
    for (const job of (data.jobs || []).filter((item) => item.status === "draft").slice(0, 2)) {
      items.push({ rank: 5, kind: "draft", title: `Finish your draft: ${job.title}`, detail: "Only you can see it until you publish", href: `/app/jobs/${job.slug}/edit`, label: "Finish draft" });
    }
  }
  const unread = (data.conversations || []).reduce((total, conversation) => total + Number(conversation.unread_count || 0), 0);
  if (unread) items.push({ rank: 4, kind: "messages", title: `${unread} unread message${unread === 1 ? "" : "s"}`, detail: "Freelancers are waiting for your reply", href: "/app/messages", label: "Open messages" });
  return items.sort((a, b) => a.rank - b.rank).slice(0, limit);
}

/** Link text for a proposal row: what the client does next with it. */
export function proposalRowAction(status) {
  if (["submitted", "viewed"].includes(status)) return "Review";
  if (["shortlisted", "interview"].includes(status)) return "Decide";
  if (status === "accepted") return "See the hire";
  return "View";
}

export function clientDeliveryRows(contracts = [], milestones = [], freelancerProfiles = []) {
  const milestoneMap = new Map();
  for (const milestone of milestones) {
    const current = milestoneMap.get(milestone.contract_id) || [];
    current.push(milestone);
    milestoneMap.set(milestone.contract_id, current);
  }
  const profileMap = new Map(freelancerProfiles.map((profile) => [profile.user_id, profile]));
  const completedStatuses = new Set(["approved", "released", "refunded"]);

  return contracts.map((contract) => {
    const contractMilestones = milestoneMap.get(contract.id) || [];
    const completedMilestones = contractMilestones.filter((milestone) => completedStatuses.has(milestone.status)).length;
    const submittedMilestones = contractMilestones.filter((milestone) => milestone.status === "submitted").length;
    const revisionMilestones = contractMilestones.filter((milestone) => milestone.status === "revision_requested").length;
    const progressPercent = contractMilestones.length
      ? Math.round((completedMilestones / contractMilestones.length) * 100)
      : contract.status === "completed" ? 100 : 0;
    const profile = profileMap.get(contract.freelancer_user_id) || null;

    return {
      contractId: contract.id,
      title: contract.title,
      status: contract.status,
      currency: contract.currency,
      totalValueMinor: contract.total_value_minor,
      hourlyRateMinor: contract.hourly_rate_minor,
      professionalName: safePublicDisplayName(profile?.display_name),
      professionalTitle: safePublicProfessionalTitle(profile?.professional_title, "Public profile unavailable"),
      averageRating: Number(profile?.average_rating || 0),
      completedContractsCount: Number(profile?.completed_contracts_count || 0),
      milestoneCount: contractMilestones.length,
      completedMilestones,
      submittedMilestones,
      revisionMilestones,
      progressPercent,
    };
  });
}

function managedResourceFilter(userId, companyId, userColumn = "client_user_id") {
  return companyId ? `${userColumn}.eq.${userId},company_id.eq.${companyId}` : `${userColumn}.eq.${userId}`;
}

async function loadClientBase(supabase, userId) {
  const clientResult = await supabase
    .from("client_profiles")
    .select("company_id,job_title,preferred_currency,billing_country")
    .eq("user_id", userId)
    .maybeSingle();
  if (clientResult.error) throw clientResult.error;
  const companyId = clientResult.data?.company_id || null;
  const [companyResult, membershipResult] = companyId ? await Promise.all([
    supabase.from("companies").select("id,owner_user_id,name,industry,company_size,country_code,website,description,verification_status,logo_path").eq("id", companyId).maybeSingle(),
    supabase.from("company_members").select("role,status").eq("company_id", companyId).eq("user_id", userId).maybeSingle(),
  ]) : [{ data: null, error: null }, { data: null, error: null }];
  if (companyResult.error) throw companyResult.error;
  if (membershipResult.error) throw membershipResult.error;
  const membershipStatus = companyResult.data?.owner_user_id === userId ? "active" : membershipResult.data?.status || null;
  const companyRole = companyResult.data?.owner_user_id === userId
    ? "owner"
    : membershipStatus === "active"
      ? membershipResult.data?.role || null
      : null;
  const access = { companyId, companyRole, membershipStatus };
  return {
    clientProfile: clientResult.data || null,
    companyId,
    company: companyResult.data || null,
    membership: membershipResult.data || null,
    companyRole,
    membershipStatus,
    canManageJobs: clientCanManageJobs(access),
    canRecruit: clientCanRecruit(access),
  };
}

async function loadClientDashboardData(supabase, userId) {
  const base = await loadClientBase(supabase, userId);
  const jobsResult = await supabase
    .from("jobs")
    .select("id,title,slug,status,visibility,category,published_at,updated_at,application_deadline")
    .or(managedResourceFilter(userId, base.companyId))
    .order("updated_at", { ascending: false })
    .limit(100);
  if (jobsResult.error) throw jobsResult.error;
  const jobs = jobsResult.data || [];
  const jobIds = jobs.map((job) => job.id);
  const proposalsResult = base.canManageJobs && jobIds.length
    ? await supabase.from("proposals").select("id,job_id,freelancer_user_id,status,proposed_rate_minor,proposed_budget_minor,currency,submitted_at,updated_at").in("job_id", jobIds).neq("status", "draft").order("updated_at", { ascending: false }).limit(100)
    : { data: [], error: null };
  if (proposalsResult.error) throw proposalsResult.error;
  const contractsResult = await supabase
    .from("contracts")
    .select("id,job_id,freelancer_user_id,title,status,currency,total_value_minor,hourly_rate_minor,updated_at")
    .or(managedResourceFilter(userId, base.companyId))
    .order("updated_at", { ascending: false })
    .limit(100);
  if (contractsResult.error) throw contractsResult.error;
  const contracts = contractsResult.data || [];
  const contractIds = contracts.map((contract) => contract.id);
  const [milestonesResult, transactionsResult, conversationsResult, savedResult] = await Promise.all([
    contractIds.length
      ? supabase.from("milestones").select("id,contract_id,title,status,amount_minor,currency,funding_source,due_at,updated_at").in("contract_id", contractIds).order("updated_at", { ascending: false }).limit(200)
      : Promise.resolve({ data: [], error: null }),
    supabase.from("payment_transactions").select("id,contract_id,milestone_id,transaction_type,status,amount_minor,currency,processed_at,created_at").or(clientTransactionFilter(userId)).order("created_at", { ascending: false }).limit(100),
    supabase.rpc("list_user_conversations", { p_limit: 100, p_offset: 0 }),
    supabase.from("saved_freelancers").select("freelancer_user_id", { count: "exact", head: true }).eq("client_user_id", userId),
  ]);
  for (const result of [milestonesResult, transactionsResult, conversationsResult, savedResult]) {
    if (result.error) throw result.error;
  }
  const proposals = proposalsResult.data || [];
  const freelancerIds = [...new Set(proposals.map((proposal) => proposal.freelancer_user_id).filter(Boolean))];
  const profilesResult = freelancerIds.length
    ? await supabase.from("freelancer_public_profiles").select("user_id,display_name,professional_title,profile_slug,availability_status,hourly_rate_minor,currency").in("user_id", freelancerIds)
    : { data: [], error: null };
  if (profilesResult.error) throw profilesResult.error;
  return {
    ...base,
    jobs,
    proposals,
    contracts,
    milestones: milestonesResult.data || [],
    transactions: transactionsResult.data || [],
    conversations: conversationsResult.data || [],
    savedTalentCount: Number(savedResult.count || 0),
    freelancerProfiles: profilesResult.data || [],
  };
}

export function clientDashboardMetrics(data) {
  const proposalDestination = data.canManageJobs === false ? "/app/jobs" : "/app/proposals";
  return [
    ["Active tasks", data.jobs.filter((job) => ["published", "paused"].includes(job.status)).length, "/app/jobs?status=published", "Published or paused task posts"],
    ["Draft tasks", data.jobs.filter((job) => job.status === "draft").length, "/app/jobs?status=draft", "Drafts you can finish and publish"],
    ["New proposals", data.proposals.filter((proposal) => proposal.status === "submitted").length, `${proposalDestination}${data.canManageJobs === false ? "" : "?status=submitted"}`, data.canManageJobs === false ? "Ask a company owner for hiring-manager access" : "Submitted and waiting for your review"],
    ["Shortlisted candidates", data.proposals.filter((proposal) => ["shortlisted", "interview"].includes(proposal.status)).length, `${proposalDestination}${data.canManageJobs === false ? "" : "?status=shortlisted"}`, data.canManageJobs === false ? "Ask a company owner for hiring-manager access" : "Shortlisted or in interview"],
    ["Contracts in progress", data.contracts.filter((contract) => ["pending_funding", "active", "paused", "disputed"].includes(contract.status)).length, "/app/contracts", "Work in progress, including funding and disputes"],
    ["Pending approvals", data.milestones.filter((milestone) => milestone.status === "submitted").length, "/app/contracts?attention=submitted", "Delivered work waiting for your approval"],
    ["Payments processing", data.transactions.filter((transaction) => ["pending", "processing"].includes(transaction.status)).length, "/app/payments?status=pending", "Escrow funding or releases still in progress"],
    ["Unread messages", data.conversations.reduce((total, conversation) => total + Number(conversation.unread_count || 0), 0), "/app/messages", "Across all your conversations"],
  ];
}

function renderMetricCards(metrics) {
  return `<section class="client-overview-grid" aria-label="Hiring overview">${metrics.map(([label, value, href, note]) => `
    <a href="${escapeHtml(href)}" data-account-route="${escapeHtml(href)}"><span>${escapeHtml(label)}</span><strong>${Number(value).toLocaleString()}</strong><small>${escapeHtml(note)}</small><b aria-hidden="true">→</b></a>`).join("")}</section>`;
}

export async function renderClientDashboard(context, shell, bindRoutes) {
  const { root, path, role, onNavigate } = context;
  swapView(root, shell("Your hiring at a glance.", "Client dashboard", '<div class="pages-account-status">Loading your hiring dashboard…</div>', { role, path }));
  bindRoutes(root, onNavigate);
  try {
    const [data, briefing] = await Promise.all([loadClientDashboardData(context.supabase, context.user.id), loadLatestBriefing(context.supabase, context.user.id)]);
    const metrics = clientDashboardMetrics(data);
    const jobMap = new Map(data.jobs.map((job) => [job.id, job]));
    const profileMap = new Map(data.freelancerProfiles.map((profile) => [profile.user_id, profile]));
    const recentJobs = data.jobs.slice(0, 5);
    const recentProposals = data.proposals.slice(0, 6);
    const firstRun = !data.jobs.length && !data.contracts.length;
    const nextActions = clientNextActions(data);
    const escrow = clientEscrowSummary(data.milestones);
    const link = (href, label, extra = "") => `<a href="${escapeHtml(href)}" data-account-route="${escapeHtml(href)}"${extra}>${label}</a>`;
    const primaryAction = data.canManageJobs
      ? link("/app/jobs/new", 'Post a task <b aria-hidden="true">→</b>')
      : data.canRecruit
        ? link("/find-talent", 'Source talent <b aria-hidden="true">→</b>')
        : link("/app/jobs", 'View company tasks <b aria-hidden="true">→</b>');
    const applicationPanelAction = data.canManageJobs
      ? link("/app/proposals", "Review all")
      : data.canRecruit
        ? link("/app/invitations", "Sent invitations")
        : link("/app/jobs", "Company tasks");
    const emptyJobAction = data.canManageJobs
      ? link("/app/jobs/new", "Post your first task")
      : data.canRecruit
        ? link("/find-talent", "Find talent")
        : link("/app/company", "Review company access");
    // First run: one clear path instead of eight zero tiles.
    const gettingStarted = `<section class="client-get-started" aria-labelledby="client-get-started-title">
        <div class="client-get-started-head"><span>Get started</span><h2 id="client-get-started-title">Hire your first freelancer in three steps</h2><p>Nothing is charged until you agree on work and fund a milestone.</p></div>
        <ol>
          <li><b aria-hidden="true">1</b><div><h3>Describe the task</h3><p>Tell Hire with AI what you need in your own words and it writes the task post, milestones and screening questions. Or write it yourself.</p><div class="client-get-started-actions">${data.canManageJobs ? `${link("/app/assistant", "✦ Describe it to Hire with AI", " data-ai-assistant-entry")}${link("/app/jobs/new", "Write it myself")}` : link("/find-talent", "Find talent")}</div></div></li>
          <li><b aria-hidden="true">2</b><div><h3>Pick who to hire</h3><p>Freelancers send proposals. We rank them against your task so you know who to read first. Message anyone, then send an offer.</p></div></li>
          <li><b aria-hidden="true">3</b><div><h3>Pay safely, milestone by milestone</h3><p>You fund each milestone into escrow before work starts. The freelancer is paid only when you approve the work. You pay exactly the agreed amount: GoWorkora’s 10% fee comes out of the freelancer’s payout.</p></div></li>
        </ol>
      </section>`;
    const nextMarkup = nextActions.length
      ? `<section class="client-next-actions" aria-labelledby="client-next-title"><header><span>Do next</span><h2 id="client-next-title">${nextActions.length === 1 ? "One thing needs you" : `${nextActions.length} things need you`}</h2></header><ul>${nextActions.map((item) => `<li data-kind="${escapeHtml(item.kind)}"><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></div>${link(item.href, escapeHtml(item.label))}</li>`).join("")}</ul></section>`
      : firstRun ? "" : '<section class="client-next-actions is-clear"><header><span>Do next</span><h2>You’re all caught up</h2></header><p>Nothing needs your action right now. New proposals, delivered work and payments to make will show here.</p></section>';
    const moneyRows = escrow.length
      ? escrow.map((row) => `<dl class="client-money-rows"${escrow.length > 1 ? ` aria-label="${escapeHtml(row.currency)} amounts"` : ""}><div><dt>In escrow now</dt><dd>${escapeHtml(moneyWithCurrency(row.heldMinor, row.currency))}</dd></div><div><dt>Released to freelancers</dt><dd>${escapeHtml(moneyWithCurrency(row.releasedMinor, row.currency))}</dd></div>${row.awaitingCount ? `<div class="is-due"><dt>Waiting for you to fund</dt><dd>${escapeHtml(moneyWithCurrency(row.awaitingMinor, row.currency))}</dd></div>` : ""}</dl>`).join("")
      : "<p>No money has moved yet. When you fund a milestone it shows here as “in escrow” until you approve the work.</p>";
    swapView(root, shell("Your hiring at a glance.", "Client dashboard", `
      <section class="client-command-hero">
        <div><span>${data.company ? "Hiring workspace" : "Hiring as an individual"}</span><h2>${escapeHtml(data.company?.name || "Your hiring")}</h2><p>Post tasks, review proposals, invite professionals and pay for approved work through escrow-protected milestones.</p></div>
        <div>${data.canManageJobs ? '<a href="/app/assistant" data-account-route="/app/assistant" data-ai-assistant-entry>✦ Hire with AI</a>' : ""}${primaryAction}${link("/find-talent", "Find talent")}</div>
      </section>
      ${firstRun ? gettingStarted : `${nextMarkup}${renderMetricCards(metrics)}`}
      <section class="client-dashboard-layout">
        <div class="client-dashboard-main">
          ${firstRun ? "" : `<section class="client-dashboard-panel">
            <header><div><span>Hiring pipeline</span><h2>Recent proposals</h2></div>${applicationPanelAction}</header>
            ${recentProposals.length ? `<div class="client-candidate-list">${recentProposals.map((proposal) => {
              const profile = profileMap.get(proposal.freelancer_user_id);
              const job = jobMap.get(proposal.job_id);
              const publicName = safePublicDisplayName(profile?.display_name);
              return `<article><span class="client-avatar" aria-hidden="true">${escapeHtml(publicName.slice(0, 2).toUpperCase())}</span><div><strong>${escapeHtml(publicName)}</strong><small>${escapeHtml(safePublicProfessionalTitle(profile?.professional_title, "Public profile unavailable"))}</small><p>${escapeHtml(job?.title || "Task no longer available")}</p></div><div><span class="client-status">${escapeHtml(humanStatus(proposal.status))}</span><a href="/app/proposals/${escapeHtml(proposal.id)}" data-account-route="/app/proposals/${escapeHtml(proposal.id)}" aria-label="${escapeHtml(proposalRowAction(proposal.status))}: ${escapeHtml(publicName)}">${escapeHtml(proposalRowAction(proposal.status))} →</a></div></article>`;
            }).join("")}</div>` : `<div class="client-empty"><h3>No proposals yet</h3><p>${data.canManageJobs ? "Proposals arrive once a task is published. Invite freelancers from Find talent to hear back sooner." : "Only company owners, administrators and hiring managers can review proposals."}</p>${data.canManageJobs ? link("/find-talent", "Invite freelancers") : ""}</div>`}
          </section>`}
          <section class="client-dashboard-panel">
            <header><div><span>Task posts</span><h2>Your tasks</h2></div>${data.jobs.length ? link("/app/jobs", "Open all tasks") : ""}</header>
            ${recentJobs.length ? `<div class="client-job-list">${recentJobs.map((job) => `<a href="/app/jobs/${escapeHtml(job.slug)}" data-account-route="/app/jobs/${escapeHtml(job.slug)}"><div><strong>${escapeHtml(job.title)}</strong><small>${escapeHtml(job.category)} · updated ${escapeHtml(formatDate(job.updated_at))}</small></div><span class="client-status">${escapeHtml(humanStatus(job.status))}</span><b aria-hidden="true">→</b></a>`).join("")}</div>` : `<div class="client-empty"><h3>No tasks yet</h3><p>${data.canManageJobs ? "Your tasks appear here. Drafts stay private until you publish them." : "Company tasks will appear here when a hiring manager creates them."}</p>${emptyJobAction}</div>`}
          </section>
        </div>
        <aside class="client-dashboard-rail">
          ${firstRun && !briefing ? "" : briefingCardMarkup(briefing)}
          <section class="client-money-card"><span>Your money</span><h2>Escrow and payments</h2>${moneyRows}<p class="client-money-note">You pay exactly the agreed amount. GoWorkora’s 10% fee ($1 minimum) is taken from the freelancer’s payout when you release, not added to yours.</p>${link(escrow.length ? "/app/payments" : "/help/contracts-and-milestones", escrow.length ? "Open payments" : "How escrow works")}</section>
          <section><span>Company</span><h2>${data.company ? "Company profile set up" : "Hiring as an individual"}</h2>${data.company ? `<dl><div><dt>Company</dt><dd>${escapeHtml(data.company.name)}</dd></div><div><dt>Your access</dt><dd>${escapeHtml(humanStatus(data.companyRole || "member"))}</dd></div><div><dt>Saved talent</dt><dd>${data.savedTalentCount.toLocaleString()}</dd></div></dl>` : `<p>Hiring for a business? Add a company profile so freelancers know who they’ll work with, and invite teammates.</p><dl><div><dt>Saved talent</dt><dd>${data.savedTalentCount.toLocaleString()}</dd></div></dl>`}${link("/app/company", data.company ? "Manage company" : "Add a company")}</section>
        </aside>
      </section>`, { role, path }));
    bindRoutes(root, onNavigate);
  } catch (error) {
    swapView(root, shell("Your hiring at a glance.", "Client dashboard", `<section class="pages-account-panel client-empty"><h2>We couldn’t load your dashboard</h2><p>${escapeHtml(safeMessage(error, "Your client workspace could not be loaded."))}</p><div class="pages-account-button-row"><a href="/app/jobs" data-account-route="/app/jobs">Open tasks</a><a href="/app/support" data-account-route="/app/support">Contact support</a></div></section>`, { role, path }));
    bindRoutes(root, onNavigate);
  }
}

function reportNavigation(path) {
  return `<nav class="client-report-nav" aria-label="Client financial reports">
    <a href="/app/reports" data-account-route="/app/reports" ${path === "/app/reports" ? 'aria-current="page"' : ""}>Overview</a>
    <a href="/app/reports/transactions" data-account-route="/app/reports/transactions" ${path === "/app/reports/transactions" ? 'aria-current="page"' : ""}>Transactions</a>
    <a href="/app/reports/invoices" data-account-route="/app/reports/invoices" ${path === "/app/reports/invoices" ? 'aria-current="page"' : ""}>Statements</a>
  </nav>`;
}

async function loadClientReportData(supabase, userId, page = 0) {
  const base = await loadClientBase(supabase, userId);
  const contractsResult = await supabase.from("contracts").select("id,title,status,freelancer_user_id,currency,total_value_minor,hourly_rate_minor,updated_at").or(managedResourceFilter(userId, base.companyId)).order("updated_at", { ascending: false }).limit(100);
  if (contractsResult.error) throw contractsResult.error;
  const contracts = contractsResult.data || [];
  const contractIds = contracts.map((contract) => contract.id);
  const freelancerIds = [...new Set(contracts.map((contract) => contract.freelancer_user_id).filter(Boolean))];
  const from = page * CLIENT_TRANSACTION_PAGE_SIZE;
  const [transactionsResult, milestonesResult, profilesResult] = await Promise.all([
    supabase.from("payment_transactions").select("id,contract_id,milestone_id,transaction_type,status,amount_minor,platform_fee_minor,net_amount_minor,currency,provider_reference,processed_at,created_at", { count: "exact" }).or(clientTransactionFilter(userId)).order("created_at", { ascending: false }).range(from, from + CLIENT_TRANSACTION_PAGE_SIZE - 1),
    contractIds.length
      ? supabase.from("milestones").select("id,contract_id,title,status,amount_minor,currency,due_at,updated_at").in("contract_id", contractIds).order("updated_at", { ascending: false }).limit(500)
      : Promise.resolve({ data: [], error: null }),
    freelancerIds.length
      ? supabase.from("freelancer_public_profiles").select("user_id,display_name,professional_title,average_rating,completed_contracts_count").in("user_id", freelancerIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [transactionsResult, milestonesResult, profilesResult]) {
    if (result.error) throw result.error;
  }
  return {
    ...base,
    contracts,
    milestones: milestonesResult.data || [],
    freelancerProfiles: profilesResult.data || [],
    transactions: transactionsResult.data || [],
    transactionCount: Number(transactionsResult.count || 0),
  };
}

function statementDocument(transaction, contract, company) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>GoWorkora client payment statement</title><style>body{font:16px/1.55 Arial,sans-serif;color:#111318;max-width:760px;margin:48px auto;padding:0 24px}header{border-bottom:4px solid #ffb000;padding-bottom:24px}h1{font-size:34px}dl{display:grid;grid-template-columns:1fr 1fr;border:1px solid #d9dde5;border-radius:12px;padding:20px;gap:18px}dt{color:#6b7280}dd{font-weight:700;margin:4px 0 0}.notice{background:#f7f8fa;border:1px solid #d9dde5;padding:16px;border-radius:10px;margin-top:28px}</style><body><header><strong>GoWorkora</strong><h1>Client payment statement</h1><p>${escapeHtml(company?.name || "Client account")}</p></header><dl><div><dt>Reference</dt><dd>${escapeHtml(transaction.provider_reference || transaction.id)}</dd></div><div><dt>Date</dt><dd>${escapeHtml(formatDate(transaction.processed_at || transaction.created_at))}</dd></div><div><dt>Contract</dt><dd>${escapeHtml(contract?.title || "Contract unavailable")}</dd></div><div><dt>Type</dt><dd>${escapeHtml(humanStatus(transaction.transaction_type))}</dd></div><div><dt>Amount</dt><dd>${escapeHtml(formatMoney(transaction.amount_minor, transaction.currency))}</dd></div><div><dt>Status</dt><dd>${escapeHtml(humanStatus(transaction.status))}</dd></div></dl><p class="notice">This file reflects an authoritative GoWorkora payment record visible to this client. It is not represented as a jurisdiction-specific tax invoice.</p></body></html>`;
}

async function reportsOverview(context, shell, bindRoutes) {
  const { root, role, path, onNavigate } = context;
  swapView(root, shell("Spending and delivery reports", "Client reports", `${reportNavigation(path)}<div class="pages-account-status">Loading client reports…</div>`, { role, path }));
  bindRoutes(root, onNavigate);
  try {
    const data = await loadClientReportData(context.supabase, context.user.id);
    const spend = summarizeClientSpend(data.transactions);
    const escrow = clientEscrowSummary(data.milestones);
    const active = data.contracts.filter((contract) => ["pending_funding", "active", "paused", "disputed"].includes(contract.status)).length;
    const completed = data.contracts.filter((contract) => contract.status === "completed").length;
    const deliveryRows = clientDeliveryRows(data.contracts, data.milestones, data.freelancerProfiles);
    swapView(root, shell("Spending and delivery reports", "Client reports", `
      ${reportNavigation(path)}
      <section class="client-report-summary"><article><span>Spend to date</span><strong>${spend.length ? spend.map((item) => escapeHtml(moneyWithCurrency(item.amountMinor, item.currency))).join("<br>") : "No spend yet"}</strong><small>Money you put into escrow, less refunds</small></article><article><span>In escrow now</span><strong>${escrow.some((row) => row.heldMinor) ? escrow.filter((row) => row.heldMinor).map((row) => escapeHtml(moneyWithCurrency(row.heldMinor, row.currency))).join("<br>") : escapeHtml(moneyWithCurrency(0))}</strong><small>Funded, waiting for you to approve and release</small></article><article><span>Active contracts</span><strong>${active}</strong><small>Awaiting funding, in progress, paused or disputed</small></article><article><span>Completed contracts</span><strong>${completed}</strong><small>Work delivered and paid</small></article></section><p class="client-money-note">You pay exactly the agreed amount. GoWorkora’s 10% fee ($1 minimum) is taken from the freelancer’s payout when you release a milestone. Nothing is charged while money waits in escrow.</p>
      <section class="pages-account-grid client-report-links"><a href="/app/reports/transactions" data-account-route="/app/reports/transactions"><strong>Transaction history</strong><span>${data.transactionCount.toLocaleString()} payment record${data.transactionCount === 1 ? "" : "s"}: every funding, release and refund, with its contract and status.</span><small>Open transactions →</small></a><a href="/app/reports/invoices" data-account-route="/app/reports/invoices"><strong>Payment statements</strong><span>Download a statement for any successful payment.</span><small>Open statements →</small></a><a href="/app/payments" data-account-route="/app/payments"><strong>Payment actions</strong><span>Fund milestones into escrow and release payment for approved work.</span><small>Open payments →</small></a></section>
      <section class="pages-account-panel client-delivery-report"><div class="client-section-heading"><div><span>Delivery</span><h2>Progress by contract</h2></div><a href="/app/contracts" data-account-route="/app/contracts">Open contracts</a></div>${deliveryRows.length ? `<div class="client-delivery-list">${deliveryRows.map((row) => `<a href="/app/contracts/${escapeHtml(row.contractId)}" data-account-route="/app/contracts/${escapeHtml(row.contractId)}"><div class="client-delivery-person"><strong>${escapeHtml(row.professionalName)}</strong><span>${escapeHtml(row.professionalTitle)}</span><small>${row.averageRating > 0 ? `${row.averageRating.toFixed(2)} average rating · ` : ""}${row.completedContractsCount.toLocaleString()} completed contract${row.completedContractsCount === 1 ? "" : "s"}</small></div><div class="client-delivery-progress"><div><span>${escapeHtml(row.title)}</span><strong>${row.totalValueMinor != null ? escapeHtml(formatMoney(row.totalValueMinor, row.currency)) : row.hourlyRateMinor != null ? `${escapeHtml(formatMoney(row.hourlyRateMinor, row.currency))}/hr` : "Terms unavailable"}</strong></div><div class="client-progress-track" role="progressbar" aria-label="${escapeHtml(row.title)} milestone progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${row.progressPercent}"><span style="width:${row.progressPercent}%"></span></div><small>${row.completedMilestones}/${row.milestoneCount} milestones approved or released${row.submittedMilestones ? ` · ${row.submittedMilestones} awaiting review` : ""}${row.revisionMilestones ? ` · ${row.revisionMilestones} in revision` : ""}</small></div><span class="client-status">${escapeHtml(humanStatus(row.status))}</span><b aria-hidden="true">→</b></a>`).join("")}</div>` : '<div class="client-empty"><h3>No contracts yet</h3><p>Milestone progress appears here once you hire a freelancer from a proposal.</p><a href="/app/proposals" data-account-route="/app/proposals">Review proposals</a></div>'}</section>`, { role, path }));
    bindRoutes(root, onNavigate);
  } catch (error) {
    swapView(root, shell("Spending and delivery reports", "Client reports", `${reportNavigation(path)}<section class="pages-account-panel client-empty"><h2>Reports unavailable</h2><p>${escapeHtml(safeMessage(error, "Client reports could not be loaded."))}</p></section>`, { role, path }));
    bindRoutes(root, onNavigate);
  }
}

async function transactionsPage(context, shell, bindRoutes) {
  const { root, role, path, onNavigate } = context;
  const params = new URLSearchParams(context.search || "");
  const page = Math.max(0, Number(params.get("page") || 1) - 1);
  swapView(root, shell("Transaction history", "Client reports", `${reportNavigation(path)}<div class="pages-account-status">Loading payment records…</div>`, { role, path }));
  bindRoutes(root, onNavigate);
  try {
    const data = await loadClientReportData(context.supabase, context.user.id, page);
    const contractMap = new Map(data.contracts.map((contract) => [contract.id, contract]));
    const pages = Math.max(1, Math.ceil(data.transactionCount / CLIENT_TRANSACTION_PAGE_SIZE));
    swapView(root, shell("Transaction history", "Client reports", `${reportNavigation(path)}<section class="pages-account-panel"><div class="client-section-heading"><div><span>Payment history</span><h2>${data.transactionCount.toLocaleString()} transaction${data.transactionCount === 1 ? "" : "s"}</h2></div><button id="client-download-transactions" type="button" ${data.transactions.length ? "" : "disabled"}>Download this page (CSV)</button></div><p class="client-report-legend"><b>Milestone funded</b>: you paid into escrow. <b>Payment released</b>: escrow paid the freelancer after you approved. <b>Refund</b>: escrow money returned to you.</p>${data.transactions.length ? `<div class="client-transaction-list">${data.transactions.map((transaction) => `<article><div><strong>${escapeHtml(transactionLabel(transaction.transaction_type))}</strong><span>${escapeHtml(contractMap.get(transaction.contract_id)?.title || "Contract unavailable")}</span><small>${escapeHtml(formatDate(transaction.processed_at || transaction.created_at))}</small></div><div><span class="client-status">${escapeHtml(humanStatus(transaction.status))}</span><strong>${escapeHtml(moneyWithCurrency(transaction.amount_minor, transaction.currency))}</strong></div></article>`).join("")}</div>` : '<div class="client-empty"><h3>No payments yet</h3><p>Fundings, releases and refunds appear here once you fund your first milestone.</p><a href="/app/payments" data-account-route="/app/payments">Go to payments</a></div>'}<div class="client-pagination"><span>Page ${Math.min(page + 1, pages)} of ${pages}</span><div>${page > 0 ? `<a href="/app/reports/transactions?page=${page}" data-account-route="/app/reports/transactions?page=${page}">Previous</a>` : ""}${page + 1 < pages ? `<a href="/app/reports/transactions?page=${page + 2}" data-account-route="/app/reports/transactions?page=${page + 2}">Next</a>` : ""}</div></div></section>`, { role, path }));
    bindRoutes(root, onNavigate);
    root.querySelector("#client-download-transactions")?.addEventListener("click", () => downloadFile(buildClientTransactionCsv(data.transactions, data.contracts), "text/csv;charset=utf-8", `goworkora-client-transactions-page-${page + 1}.csv`));
  } catch (error) {
    swapView(root, shell("Transaction history", "Client reports", `${reportNavigation(path)}<section class="pages-account-panel client-empty"><h2>Transactions unavailable</h2><p>${escapeHtml(safeMessage(error, "Payment records could not be loaded."))}</p></section>`, { role, path }));
    bindRoutes(root, onNavigate);
  }
}

async function statementsPage(context, shell, bindRoutes) {
  const { root, role, path, onNavigate } = context;
  swapView(root, shell("Receipts and payment statements", "Client reports", `${reportNavigation(path)}<div class="pages-account-status">Loading your statements…</div>`, { role, path }));
  bindRoutes(root, onNavigate);
  try {
    const data = await loadClientReportData(context.supabase, context.user.id);
    const eligible = data.transactions.filter((transaction) => transaction.status === "succeeded" && ["funding", "release", "refund"].includes(transaction.transaction_type));
    const contractMap = new Map(data.contracts.map((contract) => [contract.id, contract]));
    swapView(root, shell("Receipts and payment statements", "Client reports", `${reportNavigation(path)}<section class="pages-account-panel"><div class="client-section-heading"><div><span>Successful payments</span><h2>Download statements</h2></div></div><p>Download a statement for each successful funding, release or refund. Statements never include card or bank details.</p>${eligible.length ? `<div class="client-document-list">${eligible.map((transaction) => `<article><div><strong>${escapeHtml(contractMap.get(transaction.contract_id)?.title || "GoWorkora contract")}</strong><span>${escapeHtml(transactionLabel(transaction.transaction_type))} · ${escapeHtml(formatDate(transaction.processed_at || transaction.created_at))}</span><small>Reference ${escapeHtml((transaction.provider_reference || transaction.id).slice(0, 24))}</small></div><div><strong>${escapeHtml(moneyWithCurrency(transaction.amount_minor, transaction.currency))}</strong><button type="button" data-client-statement="${transaction.id}">Download statement</button></div></article>`).join("")}</div>` : '<div class="client-empty"><h3>No statements available</h3><p>A statement becomes available as soon as you fund your first milestone.</p></div>'}</section>`, { role, path }));
    bindRoutes(root, onNavigate);
    root.querySelectorAll("[data-client-statement]").forEach((button) => button.addEventListener("click", () => {
      const transaction = eligible.find((item) => item.id === button.dataset.clientStatement);
      if (!transaction) return;
      downloadFile(statementDocument(transaction, contractMap.get(transaction.contract_id), data.company), "text/html;charset=utf-8", `goworkora-client-statement-${transaction.id.slice(0, 12)}.html`);
    }));
  } catch (error) {
    swapView(root, shell("Receipts and payment statements", "Client reports", `${reportNavigation(path)}<section class="pages-account-panel client-empty"><h2>Statements unavailable</h2><p>${escapeHtml(safeMessage(error, "Payment statements could not be loaded."))}</p></section>`, { role, path }));
    bindRoutes(root, onNavigate);
  }
}

export async function renderClientWorkspacePage(context, shell, bindRoutes) {
  if (context.role !== "client") return false;
  if (context.path === "/app/client") return renderClientDashboard(context, shell, bindRoutes);
  if (context.path === "/app/reports") return reportsOverview(context, shell, bindRoutes);
  if (context.path === "/app/reports/transactions") return transactionsPage(context, shell, bindRoutes);
  if (context.path === "/app/reports/invoices") return statementsPage(context, shell, bindRoutes);
  return false;
}
