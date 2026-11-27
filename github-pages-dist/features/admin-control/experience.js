import {
  ADMIN_NAV_GROUPS,
  ADMIN_RESOURCE_MAP,
  ADMIN_SECTIONS,
  adminCanonicalPath,
  adminDisputeTransitions,
  adminLandingSection,
  adminRoleLabel,
  adminSectionDefinition,
  canOpenAdminSection,
  compactAdminValue,
  permittedAdminSections,
  resourceActionOptions,
  rowIdentity,
  safeAdminControlError,
  SECTION_STATUS_OPTIONS,
  collectReferenceIds,
  hasReferenceIds,
  referenceDestination,
  referenceLabel,
  navBadgeCounts,
  goSparksLabel,
} from './workflow.js';
import { bindAccountRequests, loadAccountRequests, renderAccountRequests } from './account-requests.js';
import { bindEnquiries, loadEnquiries, renderEnquiries } from './enquiries.js';
import { bindSafetyReports, loadSafetyReports, renderSafetyReports } from './safety-reports.js';
import { bindCompanies, loadCompanies, renderCompanies } from './companies.js';
import { bindDelivery, loadDelivery, renderDelivery } from './delivery.js';
import { loadReviewExtras, reviewExtrasPanels } from './review-detail.js';
import {
  ACTIVITY_PAGE_SIZE,
  activityRouteParams,
  bindActivityFeed,
  bindNotes,
  bindUser360,
  bindUserFinder,
  lazyNotesMarkup,
  renderActivityFeed,
  renderReviewStats,
  renderTriageBoard,
  renderUser360,
  reviewSlaBadge,
} from './operations.js';
import { requestActionReason } from './reason-dialog.js';
import { bindFinancials, loadFinanceView, renderFinancials } from '../admin-finance/experience.js';
import { ACCESS_SECTIONS, bindAdminAccessSection, loadAdminAccessPayload, renderAdminAccessSection } from './access.js';
import { FOUNDING_SECTIONS, bindFoundingSection, loadFoundingPayload, renderFoundingSection } from './founding.js?v=waitlist-20261127';
import { REVIEW_CHANGE_REASONS, REVIEW_REJECT_REASONS, reviewReasonLabel, submissionGapLabels } from '../../shared/profile-review.js';

const PAGE_SIZE = 30;

// One-line purpose statement shown under each control-centre heading.
const SECTION_INTROS = {
  overview: 'Today’s work queues, oldest first, then live counts across people, marketplace, trust, support and payments.',
  search: 'Find any person, job, contract, case or payment reference across the marketplace.',
  users: 'Every account on GoWorkora. Search by name, email or company, then open a person for the full picture and quick actions.',
  clients: 'Client accounts, their companies and hiring activity.',
  freelancers: 'Freelancer accounts, profile status and marketplace visibility.',
  enquiries: 'Messages sent through the contact form, including safety reports from visitors. Reply, add notes, close or turn a safety enquiry into a report.',
  'account-requests': 'Members who asked to deactivate or delete their account. Review, complete or decline each one; the member is told every time.',
  approvals: 'New client and freelancer profiles waiting for review, oldest first. Approve, ask for changes or decline each one.',
  companies: 'Client companies, verification status and size.',
  'talent-requests': 'What visitors asked for through “Tell us what you need”. Reply by email, then mark each request contacted or closed.',
  waitlist: 'People who asked to join while sign-ups are invite-only. Send them an invite link from Beta invites, then mark them invited.',
  'beta-invites': 'Founding-beta invite links. Each one welcomes new members at sign-up; it never skips profile approval.',
  jobs: 'Every job post with its publication and moderation status. Hide or restore listings here.',
  proposals: 'Proposals freelancers have submitted, with their current status.',
  invitations: 'Invitations clients have sent to freelancers and whether they were answered.',
  contracts: 'Every contract between a client and a freelancer, with its current status.',
  milestones: 'Milestones across all contracts: funding, submission and approval status.',
  deliverables: 'Files freelancers submitted against milestones.',
  'work-diaries': 'Time freelancers recorded against hourly contracts.',
  messages: 'Messages members reported as unsafe or against the rules.',
  disputes: 'Open and closed dispute cases. Open a case to review evidence, assign it and record a decision.',
  reports: 'Safety reports about accounts. Triage, investigate and resolve each case.',
  support: 'Support requests from members, ordered by response deadline.',
  financials: 'Platform income, expenses, projections and per-account breakdowns. Amounts stay in their own currency.',
  payments: 'Every escrow funding, release and refund, with platform fees and provider references.',
  invoices: 'Statements generated from successful payments.',
  credits: 'GoSparks and account credit adjustments. Large credits need a second administrator to approve.',
  content: 'Categories and skills that power job posts and talent search.',
  settings: 'Platform-wide settings. Changes apply immediately and are audited.',
  'feature-flags': 'Switch platform features on or off. Changes apply immediately and are audited.',
  audit: 'Who did what, to whom and why. A permanent, readable record of every administrator action.',
  system: 'Service health signals reported by the platform.',
  'admin-team': 'Administrators, their roles and what each one can do. Add administrators, change roles and switch access off.',
  roles: 'Every administrator role and exactly what it allows, feature by feature. Create roles and switch permissions on or off.',
  'view-as': 'Open a read-only, 30-minute view of a freelancer or client account to see exactly what they see.',
};

const MANAGE_PERMISSIONS = {
  // Sections whose rows offer audited actions (each asks for its reason in a dialog).
  users: 'users.restrict',
  clients: 'users.restrict',
  freelancers: 'users.restrict',
  companies: 'companies.manage',
  jobs: 'marketplace.moderate',
  contracts: 'marketplace.moderate',
  'work-diaries': 'marketplace.moderate',
  messages: 'communications.report_manage',
  disputes: 'trust.manage',
  reports: 'trust.manage',
  support: 'support.manage',
  content: 'content.manage',
  settings: 'settings.manage',
  'feature-flags': 'feature_flags.manage',
  credits: 'credits.issue',
  'admin-team': 'admin_team.manage',
  roles: 'admin_roles.manage',
};

const SECTION_FIELDS = {
  companies: ['name', 'industry', 'verification_status', 'company_size', 'country_code', 'created_at'],
  jobs: ['title', 'category', 'status', 'moderation_status', 'visibility', 'currency', 'created_at'],
  proposals: ['job_id', 'freelancer_user_id', 'status', 'proposal_amount', 'submitted_at'],
  invitations: ['job_id', 'client_user_id', 'freelancer_user_id', 'status', 'expires_at', 'created_at'],
  contracts: ['title', 'client_user_id', 'freelancer_user_id', 'status', 'contract_type', 'currency', 'created_at'],
  milestones: ['title', 'contract_id', 'status', 'amount_minor', 'currency', 'due_at'],
  deliverables: ['milestone_id', 'submitted_by_user_id', 'version_number', 'file_name', 'content_type', 'size_bytes', 'created_at'],
  'work-diaries': ['contract_id', 'freelancer_user_id', 'work_date', 'minutes', 'billable', 'status'],
  messages: ['message_id', 'reporter_user_id', 'reason', 'status', 'created_at'],
  payments: ['transaction_type', 'contract_id', 'amount_minor', 'platform_fee_minor', 'currency', 'status', 'provider_reference_suffix', 'created_at'],
  transactions: ['transaction_type', 'contract_id', 'amount_minor', 'currency', 'status', 'provider_reference_suffix', 'created_at'],
  invoices: ['invoice_number', 'contract_id', 'amount_minor', 'currency', 'status', 'created_at'],
  credits: ['user_id', 'credit_type', 'direction', 'amount', 'currency', 'reason_code', 'created_at'],
  disputes: ['contract_id', 'category', 'status', 'assigned_admin_user_id', 'created_at', 'updated_at'],
  reports: ['reported_user_id', 'category', 'status', 'assigned_admin_user_id', 'created_at'],
  support: ['reference_code', 'subject', 'user_id', 'category', 'priority', 'service_deadline_at', 'status', 'assigned_admin_user_id', 'updated_at'],
  content: ['name', 'slug', 'category', 'is_active', 'created_at'],
  settings: ['key', 'value', 'description', 'is_public', 'updated_at'],
  'feature-flags': ['flag_key', 'description', 'enabled', 'configuration', 'updated_at'],
  audit: ['action', 'entity_table', 'entity_id', 'actor_user_id', 'correlation_id', 'created_at'],
  'admin-team': ['display_name', 'email', 'role_key', 'status', 'updated_at'],
};


// Payment summaries arrive in minor units (cents); show them as money, not raw integers.
function adminMinorMoney(value, currency) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: String(currency || 'USD').toUpperCase() }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency || ''}`.trim();
  }
}

// Money columns are stored in minor units; GoSpark (application) credits are counts.
// Columns whose values are stored as machine keys (snake_case enums) and should
// read as plain words in the console.
const ENUM_FIELDS = new Set(['status', 'category', 'credit_type', 'direction', 'reason_code', 'role_key', 'transaction_type', 'contract_type', 'visibility', 'priority', 'action', 'entity_table', 'company_size', 'reason', 'experience_level', 'engagement_type']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELD_LABELS = {
  job_id: 'Job', contract_id: 'Contract', milestone_id: 'Milestone', message_id: 'Message', entity_id: 'Record',
  client_user_id: 'Client', freelancer_user_id: 'Freelancer', user_id: 'Account', reporter_user_id: 'Reported by',
  reported_user_id: 'Reported account', submitted_by_user_id: 'Submitted by', assigned_admin_user_id: 'Assigned to',
  actor_user_id: 'Performed by', correlation_id: 'Correlation ref', proposal_amount: 'Proposed amount', proposed_rate_minor: 'Hourly rate',
  amount_minor: 'Amount', platform_fee_minor: 'Platform fee', provider_reference_suffix: 'Provider ref',
  service_deadline_at: 'Respond by', created_at: 'Created', updated_at: 'Updated', submitted_at: 'Submitted',
  expires_at: 'Expires', due_at: 'Due', work_date: 'Work date', size_bytes: 'Size', content_type: 'File type',
  version_number: 'Version', role_key: 'Role', flag_key: 'Flag', is_active: 'Active', is_public: 'Public',
  entity_table: 'Record type', reason_code: 'Reason', credit_type: 'Credit type', moderation_status: 'Moderation',
  verification_status: 'Verification', country_code: 'Country', company_size: 'Company size', minutes: 'Time',
};

export function adminFieldLabel(field) {
  return FIELD_LABELS[field] || safeKeyLabel(String(field).replace(/_minor$/, '').replace(/_at$/, '').replace(/_id$/, ''));
}

export function adminEnumLabel(value) {
  const text = String(value ?? '').replace(/[._]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
}

// UUID references render as a short, copy-friendly code that links to the
// most useful admin view for that record rather than a wall of raw ids.
function adminReferenceHref(field, value) {
  if (field === 'contract_id') return adminCanonicalPath('contracts', null, { q: value });
  if (field === 'job_id') return adminCanonicalPath('jobs', null, { q: value });
  if (field === 'milestone_id') return adminCanonicalPath('milestones', null, { q: value });
  if (/user_id$/.test(field) || field === 'user_id') return adminCanonicalPath('users', value);
  return adminCanonicalPath('search', null, { q: value });
}

// Names for the people and records the current page refers to, loaded once
// per page by admin_reference_labels (see loadReferenceLabels).
let activeLabels = {};

function adminFieldMarkup(field, row, esc) {
  const value = row?.[field];
  if (typeof value === 'string' && UUID_PATTERN.test(value)) {
    const label = referenceLabel(field, value, activeLabels);
    if (label) {
      const href = referenceDestination(field, value);
      return `<a class="admin-ref admin-ref-named" href="${esc(href)}" data-admin-route="${esc(href)}" title="${esc(label.secondary || value)}">${esc(label.text)}</a>${label.secondary ? `<small class="admin-ref-secondary">${esc(label.secondary)}</small>` : ''}`;
    }
    const href = adminReferenceHref(field, value);
    return `<a class="admin-ref" href="${esc(href)}" data-admin-route="${esc(href)}" title="${esc(value)}"><code>${esc(value.slice(0, 8))}</code></a>`;
  }
  return esc(adminFieldValue(field, row));
}

function adminFieldValue(field, row) {
  const value = row?.[field];
  if (field !== 'proposal_amount' && (value === null || value === undefined || value === '')) return '—';
  if (field.endsWith('_minor')) return adminMinorMoney(value, row.currency);
  if (field === 'proposal_amount') {
    if (row.proposed_budget_minor != null) return adminMinorMoney(row.proposed_budget_minor, row.currency);
    if (row.proposed_rate_minor != null) return `${adminMinorMoney(row.proposed_rate_minor, row.currency)}/hr`;
    return '—';
  }
  if (field === 'minutes') return `${Math.floor(Number(value) / 60)}h ${Number(value) % 60}m`;
  if (field === 'size_bytes') { const bytes = Number(value); return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }
  if (ENUM_FIELDS.has(field) || field.endsWith('_status')) return adminEnumLabel(value);
  if (field === 'amount' && row.credit_type) {
    return row.credit_type === 'application' || !row.currency
      ? goSparksLabel(value)
      : adminMinorMoney(value, row.currency);
  }
  return compactAdminValue(value);
}

function resultData(result) {
  if (result.error) throw result.error;
  return result.data;
}

export async function loadAdminControlView({ supabase, route, previousContext = null }) {
  const context = previousContext || resultData(await supabase.rpc('admin_current_context'));
  if (!context) throw new Error('Administrator access is required.');
  if (!canOpenAdminSection(route.section, context.permissions || [])) {
    // A role without the overview lands on its first permitted section.
    const landing = route.section === 'overview' && !route.id ? adminLandingSection(context.permissions || []) : null;
    if (landing) return { context, payload: null, redirect: adminCanonicalPath(landing), loadedAt: new Date().toISOString() };
    throw new Error('Administrator permission is required.');
  }

  let payload = null;
  if (ACCESS_SECTIONS.has(route.section)) {
    payload = await loadAdminAccessPayload({ supabase, route });
  } else if (FOUNDING_SECTIONS.has(route.section)) {
    payload = await loadFoundingPayload({ supabase, route });
  } else if (route.section === 'overview') {
    const [overview, triage, mine] = await Promise.all([
      supabase.rpc('admin_control_overview'),
      supabase.rpc('admin_triage_summary'),
      supabase.rpc('admin_my_queue'),
    ]);
    payload = { ...(resultData(overview) || {}), triage: resultData(triage) || { queues: [] }, my_queue: mine.error ? null : mine.data };
  } else if (route.section === 'search') {
    payload = route.query.length >= 2
      ? resultData(await supabase.rpc('admin_global_search', {
        p_query: route.query,
        p_limit: PAGE_SIZE,
        p_offset: (route.page - 1) * PAGE_SIZE,
      })) || []
      : [];
  } else if (['users', 'clients', 'freelancers'].includes(route.section)) {
    payload = route.id
      ? resultData(await supabase.rpc('admin_user_360', { p_user_id: route.id }))
      : resultData(await supabase.rpc('admin_user_directory', {
        p_query: route.query,
        p_role: route.section === 'users' ? null : route.section.replace(/s$/, ''),
        p_status: route.status,
        p_limit: PAGE_SIZE,
        p_offset: (route.page - 1) * PAGE_SIZE,
      })) || [];
  } else if (route.section === 'approvals') {
    if (route.id) {
      payload = resultData(await supabase.rpc('admin_profile_review_detail', { p_user_id: route.id }));
      const avatarPath = payload?.profile?.avatar_path;
      if (avatarPath) {
        const signed = await supabase.storage.from('profile-avatars').createSignedUrl(avatarPath, 600);
        payload.avatar_url = signed.data?.signedUrl || null;
      }
      if (payload) payload.extras = await loadReviewExtras(supabase, route.id).catch(() => null);
    } else {
      let demoCounts = {};
      const [queue, stats] = await Promise.all([
        supabase.rpc('admin_profile_review_queue', {
          p_status: route.status || 'pending',
          p_role: route.role,
          p_limit: PAGE_SIZE,
          p_offset: (route.page - 1) * PAGE_SIZE,
        }),
        supabase.rpc('admin_review_queue_stats'),
        supabase.rpc('admin_review_demo_counts'),
      ]).then(([queueResult, statsResult, demoResult]) => { demoCounts = demoResult.error ? {} : demoResult.data || {}; return [queueResult, statsResult]; });
      payload = resultData(queue) || { rows: [], total: 0, counts: {} };
      payload.demo_counts = demoCounts;
      payload.stats = stats.error ? null : stats.data;
    }
  } else if (route.section === 'disputes' && route.id) {
    payload = resultData(await supabase.rpc('admin_dispute_detail', { p_dispute_id: route.id }));
  } else if (route.section === 'financials') {
    payload = await loadFinanceView({ supabase, route });
  } else if (route.section === 'system') {
    payload = resultData(await supabase.rpc('admin_system_health')) || {};
    payload.delivery = await loadDelivery(supabase, route).catch(() => null);
  } else if (route.section === 'companies' && !route.id) {
    payload = await loadCompanies(supabase, route);
  } else if (route.section === 'account-requests') {
    payload = await loadAccountRequests(supabase, route);
  } else if (route.section === 'enquiries') {
    payload = await loadEnquiries(supabase, route);
  } else if (route.section === 'reports' && !route.id) {
    payload = await loadSafetyReports(supabase, route);
  } else if (route.section === 'audit' && route.params?.view !== 'raw') {
    const { area, user } = activityRouteParams(route);
    payload = resultData(await supabase.rpc('admin_activity_feed', {
      p_query: route.query || null,
      p_area: area,
      p_user_id: user,
      p_limit: ACTIVITY_PAGE_SIZE,
      p_offset: (route.page - 1) * ACTIVITY_PAGE_SIZE,
    })) || { rows: [], total: 0, areas: [] };
  } else {
    const resource = ADMIN_RESOURCE_MAP[route.section];
    if (!resource) throw new Error('This administrator destination is unavailable.');
    payload = resultData(await supabase.rpc('admin_resource_list', {
      p_resource: resource,
      p_query: route.query,
      p_status: route.status,
      p_limit: PAGE_SIZE,
      p_offset: (route.page - 1) * PAGE_SIZE,
    })) || { rows: [], total: 0 };
  }
  await loadReferenceLabels(supabase, route, payload);
  // Today counts drive the navigation badges on every page.
  let triage = route.section === 'overview' ? payload?.triage || null : null;
  if (!triage && (context.permissions || []).includes('overview.read')) {
    const result = await supabase.rpc('admin_triage_summary');
    triage = result.error ? null : result.data;
  }
  return { context, payload, triage, loadedAt: new Date().toISOString() };
}

// Swaps uuid prefixes for names: one admin_reference_labels call per page for
// the people, contracts, jobs and milestones the rows mention.
async function loadReferenceLabels(supabase, route, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const rows = route.section === 'disputes' && route.id
    ? [payload.dispute].filter(Boolean)
    : [...(Array.isArray(payload.rows) ? payload.rows : []), ...(Array.isArray(payload.pending_requests) ? payload.pending_requests : [])];
  const refs = collectReferenceIds(rows);
  if (!hasReferenceIds(refs)) return;
  const result = await supabase.rpc('admin_reference_labels', {
    p_user_ids: refs.users, p_contract_ids: refs.contracts, p_job_ids: refs.jobs, p_milestone_ids: refs.milestones,
  });
  if (!result.error && result.data) payload.labels = result.data;
}

function statusClass(value) {
  const normalized = String(value || '').toLowerCase();
  if (/active|published|verified|resolved|succeeded|healthy|enabled|posted/.test(normalized)) return 'positive';
  if (/pending|submitted|review|processing|paused|waiting|degraded/.test(normalized)) return 'warning';
  if (/failed|rejected|suspended|deactivated|hidden|closed|void|unavailable|inactive/.test(normalized)) return 'negative';
  return 'neutral';
}

function safeKeyLabel(key) {
  return String(key || '').replaceAll('_', ' ').replaceAll('-', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const OVERVIEW_LABELS = {
  new_week: 'Joined this week', new_today: 'Joined today', genuine_total: 'Total accounts (excl. demo)',
  active_clients: 'Active clients', active_freelancers: 'Active freelancers', suspended_accounts: 'Suspended',
  pending_verification: 'Awaiting verification', incomplete_onboarding: 'Onboarding not finished', pending_approvals: 'Profiles awaiting approval',
  active_restrictions: 'Active restrictions', published_jobs: 'Published jobs', draft_jobs: 'Draft jobs',
  open_proposals: 'Open proposals', pending_invitations: 'Pending invitations', active_contracts: 'Active contracts',
  pending_milestones: 'Pending milestones', open_disputes: 'Disputes not yet closed (incl. resolved)', open_reports: 'Open safety reports',
  open_message_reports: 'Reported messages', unassigned_cases: 'Unassigned cases', urgent_cases: 'Urgent cases',
  open_support: 'Open support requests', open_cases: 'Open cases', service_deadline_missed: 'Past response deadline',
  failed_payments: 'Failed payments', failed_webhooks: 'Payment events needing retry', pending_credit_approvals: 'Credits awaiting approval',
  failed_email_deliveries: 'Failed emails', notification_queue_pending: 'Notifications queued', last_health_event: 'Last health event',
};

function renderOverview(payload, esc) {
  const groups = [
    ['People', payload.users || {}, 'users'],
    ['Marketplace', payload.marketplace || {}, 'jobs'],
    ['Trust & safety', payload.trust || {}, 'reports'],
    ['Support', payload.support || {}, 'support'],
    ['Financial operations', payload.financial || {}, 'payments'],
    ['System', payload.system || {}, 'system'],
  ];
  return `${renderTriageBoard(payload.triage, esc, new Date(), payload.my_queue)}<h2 class="admin-section-subheading">Platform numbers</h2><section class="admin-overview-grid">${groups.map(([title, values, destination]) => `
    <article class="admin-overview-card">
      <div><span>${esc(title)}</span><a href="${esc(adminCanonicalPath(destination))}" data-admin-route="${esc(adminCanonicalPath(destination))}">Open ${esc(title.toLowerCase())} →</a></div>
      <section>${Object.entries(values).filter(([, value]) => typeof value !== 'object').map(([key, value]) => `
        <div><small>${esc(OVERVIEW_LABELS[key] || safeKeyLabel(key))}</small><strong>${esc(compactAdminValue(value))}</strong></div>`).join('') || '<p>No figures to show yet.</p>'}</section>
      ${Array.isArray(values.by_currency) && values.by_currency.length ? `<div class="admin-currency-summary">${values.by_currency.map((row) => `<div><strong>${esc(row.currency)}</strong><span>${esc(adminMinorMoney(row.succeeded_amount_minor, row.currency))} succeeded transaction volume</span><small>${esc(adminMinorMoney(row.platform_fee_minor, row.currency))} fees · ${esc(adminMinorMoney(row.pending_amount_minor, row.currency))} pending · ${esc(compactAdminValue(row.failed_count))} failed</small></div>`).join('')}</div>` : ''}
    </article>`).join('')}</section>`;
}

function renderUserDirectory(rows, route, esc) {
  if (!rows.length) return emptyState('No users found', 'Try a different search or account-status filter.');
  return `<section class="admin-user-list">${rows.map((row) => `
    <a class="admin-user-row" href="${esc(adminCanonicalPath('users', row.user_id))}" data-admin-route="${esc(adminCanonicalPath('users', row.user_id))}">
      <span class="admin-avatar" aria-hidden="true">${esc((row.display_name || 'U').slice(0, 2).toUpperCase())}</span>
      <div><strong>${esc(row.display_name || 'Unnamed account')}</strong><small>${esc(row.email || 'Email protected')}</small></div>
      <span>${esc(safeKeyLabel(row.marketplace_role))}</span>
      <span class="admin-status ${statusClass(row.account_status)}">${esc(safeKeyLabel(row.account_status))}</span>
      ${row.profile_review_status && row.marketplace_role !== 'admin' ? `<span class="admin-status ${reviewStatusClass(row.profile_review_status)}" title="Profile approval">${esc(reviewStatusLabel(row.profile_review_status))}</span>` : ''}
      <div class="admin-row-numbers"><small>${esc(String(row.active_contracts || 0))} active contracts</small><small>${esc(String(row.risk_flags || 0))} active restrictions</small></div>
    </a>`).join('')}</section>${pagination(route, Number(rows[0]?.total_count || rows.length), esc)}`;
}

function renderUserDetail(detail, route, permissions, esc) {
  if (!detail?.profile) return emptyState('User unavailable', 'This account does not exist or is outside your permission scope.');
  const profile = detail.profile;
  const restrictions = detail.restrictions || [];
  const balances = detail.credit_balances || [];
  const canRestrict = permissions.includes('users.restrict');
  const activitySections = [
    ['Jobs', 'jobs'], ['Proposals', 'proposals'], ['Invitations', 'invitations'],
    ['Contracts', 'contracts'], ['Work diaries', 'work-diaries'], ['Message reports', 'messages'],
    ['Payments', 'payments'], ['Invoices', 'invoices'], ['Credits', 'credits'],
    ['Disputes', 'disputes'], ['Safety reports', 'reports'], ['Support', 'support'],
  ].filter(([, section]) => canOpenAdminSection(section, permissions));
  const reasonField = (id) => `<label for="${id}">Reason (recorded in the audit history)<textarea id="${id}" name="reason" required minlength="10" maxlength="1000"></textarea></label>`;
  const restrictionsPanel = `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Enforcement</span><h2>Scoped restrictions</h2></div><strong>${esc(String(restrictions.filter((item) => item.status === 'active').length))} active</strong></div>
        ${restrictions.length ? `<div class="admin-record-stack">${restrictions.map((item) => `<article><div><strong>${esc(safeKeyLabel(item.scope))}</strong><small>${esc(item.reason_code)}${item.expires_at ? ` · until ${esc(compactAdminValue(item.expires_at))}` : ''}</small></div><span class="admin-status ${statusClass(item.status)}">${esc(item.status)}</span>${item.status === 'active' && canRestrict ? `<details class="admin-action-box admin-confirm-box"><summary>Release this restriction…</summary><p>The member can use ${esc(safeKeyLabel(item.scope).toLowerCase())} again straight away and is told in the app and by email. You give the internal reason next.</p><button type="button" data-release-restriction="${esc(item.id)}" data-scope="${esc(safeKeyLabel(item.scope))}">Release restriction</button></details>` : ''}</article>`).join('')}</div>` : '<p class="admin-notes-empty">No restriction history.</p>'}
        ${canRestrict ? `<details class="admin-action-box"><summary>Apply scoped restriction</summary><form id="admin-restriction-form" class="admin-form"><input type="hidden" name="user_id" value="${esc(profile.id)}"><label>Scope<select name="scope">${['full_account','login_lock','job_posting','proposal_submission','invitation','messaging','contract_creation','file_upload','payment','withdrawal','profile_publication','temporary_review_hold','financial_hold'].map((value) => `<option value="${value}">${esc(safeKeyLabel(value))}</option>`).join('')}</select></label><label>Reason code<input name="reason_code" value="policy_review" pattern="[a-z0-9._\\-]+" required></label><label>Expires (optional)<input type="datetime-local" name="expires_at"></label>${reasonField('restriction-reason')}<label>Message to the member (optional)<textarea name="member_message" maxlength="1000" placeholder="Added to the notice the member receives. The internal reason is never shared."></textarea></label><label>Internal note<textarea name="internal_note" maxlength="10000"></textarea></label><button type="submit">Apply restriction</button></form></details>` : ''}
      </article>`;
  const creditPanel = balances.length ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Ledger-backed</span><h2>Credit balances</h2></div></div><div class="admin-record-stack">${balances.map((item) => `<article><div><strong>${esc(item.type === 'application' ? 'GoSparks' : safeKeyLabel(item.type))}</strong><small>${esc(item.currency || 'Units')}</small></div><strong>${esc(String(item.balance || 0))}</strong></article>`).join('')}</div>${permissions.includes('credits.read') ? `<a href="${esc(adminCanonicalPath('credits', null, { q: profile.id }))}" data-admin-route="${esc(adminCanonicalPath('credits', null, { q: profile.id }))}">Credit history →</a>` : ''}</article>` : '';
  const activityPanel = activitySections.length ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Permission-scoped</span><h2>Account activity</h2></div></div><nav class="admin-activity-links" aria-label="Account activity destinations">${activitySections.map(([label, section]) => { const destination = adminCanonicalPath(section, null, { q: profile.id }); return `<a href="${esc(destination)}" data-admin-route="${esc(destination)}"><span>${esc(label)}</span><strong>Open filtered view →</strong></a>`; }).join('')}</nav></article>` : '';
  return renderUser360(detail, permissions, esc, { restrictionsPanel, creditPanel, activityPanel });
}

const REVIEW_STATUS_LABELS = {
  draft: 'Not submitted', pending: 'Pending approval', changes_requested: 'Changes requested', approved: 'Approved', rejected: 'Not approved',
};
function reviewStatusLabel(status) { return REVIEW_STATUS_LABELS[status] || safeKeyLabel(status); }
function reviewStatusClass(status) {
  return status === 'approved' ? 'positive' : status === 'rejected' ? 'negative' : status === 'draft' ? 'neutral' : 'warning';
}

function reviewCheckFlags(checks = {}, esc) {
  const flags = [];
  if (checks.contact_details) flags.push(['negative', 'Contact details in profile text']);
  if (checks.missing_photo) flags.push(['warning', 'No profile photo']);
  if (Number(checks.duplicate_name_count) > 0) flags.push(['warning', `Same name as ${checks.duplicate_name_count} other ${Number(checks.duplicate_name_count) === 1 ? 'account' : 'accounts'}`]);
  if (Number(checks.same_email_domain_count) > 0) flags.push(['neutral', `${checks.same_email_domain_count} other ${Number(checks.same_email_domain_count) === 1 ? 'account uses' : 'accounts use'} @${checks.email_domain}`]);
  return flags.map(([tone, label]) => `<span class="admin-status ${tone}">${esc(label)}</span>`).join('');
}

function renderApprovalsQueue(payload, route, esc) {
  const status = route.status || 'pending';
  const counts = payload?.counts || {};
  const rows = payload?.rows || [];
  const tabs = ['pending', 'changes_requested', 'rejected', 'approved'].map((key) => {
    const destination = adminCanonicalPath('approvals', null, { status: key === 'pending' ? null : key, role: route.role });
    const demo = Number(payload?.demo_counts?.[key] || 0);
    return `<a href="${esc(destination)}" data-admin-route="${esc(destination)}" class="${status === key ? 'active' : ''}" aria-current="${status === key ? 'page' : 'false'}">${esc(reviewStatusLabel(key))}<strong>${esc(String(counts[key] ?? 0))}</strong>${demo ? `<small class="admin-tab-demo">incl. ${esc(String(demo))} demo</small>` : ''}</a>`;
  }).join('');
  const roles = [[null, 'All roles'], ['freelancer', 'Freelancers'], ['client', 'Clients']].map(([role, label]) => {
    const destination = adminCanonicalPath('approvals', null, { status: status === 'pending' ? null : status, role });
    return `<a href="${esc(destination)}" data-admin-route="${esc(destination)}" class="${(route.role || null) === role ? 'active' : ''}">${esc(label)}</a>`;
  }).join('');
  const list = rows.length ? `<section class="admin-approval-list">${rows.map((row) => {
    const checks = row.checks || {};
    const destination = adminCanonicalPath('approvals', row.user_id);
    return `<a class="admin-approval-row" href="${esc(destination)}" data-admin-route="${esc(destination)}">
      <span class="admin-avatar" aria-hidden="true">${esc((row.display_name || 'U').slice(0, 2).toUpperCase())}</span>
      <div class="admin-approval-main"><strong>${esc(row.display_name || 'Unnamed account')}</strong><small>${esc(safeKeyLabel(row.role))} · ${esc(row.headline || '—')}</small><small>${esc(row.email || '')}</small></div>
      <div class="admin-approval-meta"><span class="admin-status ${reviewStatusClass(row.status)}">${esc(reviewStatusLabel(row.status))}</span>${reviewSlaBadge(row, esc)}<small>Submitted ${esc(compactAdminValue(row.submitted_at || row.created_at))}</small></div>
      <div class="admin-approval-checks"><span class="admin-completeness"><i style="width:${Math.max(0, Math.min(100, Number(checks.completeness || 0)))}%"></i></span><small>${esc(String(checks.completeness ?? 0))}% complete</small>${reviewCheckFlags(checks, esc)}</div>
    </a>`;
  }).join('')}</section>${pagination(route, Number(payload?.total || 0), esc)}` : emptyState(status === 'pending' ? 'No profiles waiting' : 'Nothing here', status === 'pending' ? 'New profiles appear here as soon as they are submitted.' : 'No profiles have this review status for the selected role.');
  return `${status === 'pending' ? renderReviewStats(payload?.stats, esc) : ''}<nav class="admin-approval-tabs" aria-label="Review status">${tabs}</nav><nav class="admin-approval-roles" aria-label="Account type">${roles}</nav>${list}`;
}

function approvalFacts(entries, esc) {
  const rows = entries.filter(([, value]) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && !value.length));
  return rows.length ? `<dl class="admin-case-facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(Array.isArray(value) ? value.join(', ') : compactAdminValue(value))}</dd></div>`).join('')}</dl>` : '<p>Nothing added.</p>';
}

function renderApprovalDetail(detail, permissions, esc) {
  if (!detail?.profile) return emptyState('Profile unavailable', 'This profile does not exist or is not a client or freelancer account.');
  const profile = detail.profile;
  const freelancer = detail.freelancer;
  const client = detail.client;
  const checks = detail.checks || {};
  const name = `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || profile.display_name || profile.full_name || 'Unnamed account';
  const canReview = permissions.includes('users.review');
  const back = adminCanonicalPath('approvals');
  const missing = submissionGapLabels(checks.missing || []);
  const money = (minor, currency) => (minor == null ? null : adminMinorMoney(minor, currency));
  const reasonBoxes = (reasons, name) => reasons.map(([value, label]) => `<label class="admin-checkbox"><input type="checkbox" name="${name}" value="${esc(value)}"> ${esc(label)}</label>`).join('');
  const roleFacts = freelancer ? `
      <article class="admin-panel"><div class="admin-panel-heading"><div><span>Expertise</span><h2>${esc(freelancer.professional_title || 'No title')}</h2></div></div>
        ${approvalFacts([['Main category', freelancer.primary_category], ['Specialties', freelancer.specialties], ['Experience level', freelancer.experience_level ? safeKeyLabel(freelancer.experience_level) : null], ['Years of experience', freelancer.years_experience], ['Hourly rate', money(freelancer.hourly_rate_minor, freelancer.currency)], ['Hours per week', freelancer.weekly_capacity_hours], ['Minimum project', money(freelancer.minimum_project_minor, freelancer.currency)], ['Skills', freelancer.skills], ['Languages', (freelancer.languages || []).map((item) => `${item.name} (${item.level})`)], ['Public profile URL', freelancer.profile_slug ? `/find-talent/${freelancer.profile_slug}` : null]], esc)}
        <h3>Bio</h3><p class="admin-approval-bio">${esc(freelancer.bio || 'No bio yet.')}</p>
      </article>
      <article class="admin-panel"><div class="admin-panel-heading"><div><span>Proof of work</span><h2>${detail.extras ? 'Certifications and links' : 'Experience and links'}</h2></div></div>
        ${approvalFacts([['Work history', detail.extras ? null : (freelancer.work_history || []).map((item) => `${item.title} at ${item.company}`)], ['Education', detail.extras ? null : (freelancer.education || []).map((item) => `${item.qualification}, ${item.institution}`)], ['Certifications', freelancer.certifications], ['Portfolio projects', detail.extras ? null : freelancer.portfolio_count], ['Links', Object.entries(freelancer.links || {}).map(([key, value]) => `${safeKeyLabel(key)}: ${value}`)]], esc)}
      </article>` : client ? `
      <article class="admin-panel"><div class="admin-panel-heading"><div><span>Hiring</span><h2>${esc(client.independent_client ? 'Hiring as an individual' : client.company?.name || 'Company not added')}</h2></div></div>
        ${approvalFacts([['Job title', client.job_title], ['Company size', client.company?.company_size], ['Industry', client.company?.industry], ['Website', client.company?.website], ['Company description', client.company?.description], ['Hiring categories', client.hiring_categories], ['Typical project size', client.typical_project_size], ['Engagement', client.preferred_engagement_type ? safeKeyLabel(client.preferred_engagement_type) : null], ['Hiring timeline', client.hiring_urgency ? safeKeyLabel(client.hiring_urgency) : null], ['Billing', [client.billing_country, client.preferred_currency].filter(Boolean).join(' · ')]], esc)}
      </article>` : '';
  return `<section class="admin-detail-grid admin-approval-detail">
    <article class="admin-panel admin-user-summary">
      <a href="${esc(back)}" data-admin-route="${esc(back)}">← Approvals queue</a>
      <div class="admin-profile-heading">${detail.avatar_url ? `<a class="admin-approval-photo-link" href="${esc(detail.avatar_url)}" target="_blank" rel="noopener noreferrer" title="Open the full-size photo"><img class="admin-approval-photo admin-approval-photo-large" src="${esc(detail.avatar_url)}" alt="Profile photo of ${esc(name)}"></a>` : `<span class="admin-avatar large">${esc(name.slice(0, 2).toUpperCase())}</span>`}<div><h2>${esc(name)}</h2><p>${esc(profile.email || '')}</p><span class="admin-status ${reviewStatusClass(profile.review_status)}">${esc(reviewStatusLabel(profile.review_status))}</span></div></div>
      ${approvalFacts([['Account type', safeKeyLabel(profile.role)], ['Display name', profile.display_name], ['Location', [profile.city, profile.country_code].filter(Boolean).join(', ')], ['Timezone', profile.timezone], ['Phone added', profile.phone_added ? 'Yes' : 'No'], ['Joined', profile.created_at], ['Submitted', profile.submitted_at], ['Last decision', profile.reviewed_at]], esc)}
      <section class="admin-approval-checklist"><h3>Automatic checks</h3><div class="admin-approval-score"><span class="admin-completeness"><i style="width:${Math.max(0, Math.min(100, Number(checks.completeness || 0)))}%"></i></span><strong>${esc(String(checks.completeness ?? 0))}% complete</strong></div><div class="admin-approval-flags">${reviewCheckFlags(checks, esc) || '<span class="admin-status positive">No warnings</span>'}</div>${missing.length ? `<p><strong>Missing:</strong> ${esc(missing.join(', '))}</p>` : ''}<a href="${esc(adminCanonicalPath('users', profile.id))}" data-admin-route="${esc(adminCanonicalPath('users', profile.id))}">Open account record →</a></section>
    </article>
    <section class="admin-detail-stack">
      ${roleFacts}
      ${'extras' in detail ? reviewExtrasPanels(detail, detail.extras, esc) : ''}
      ${canReview ? `<article class="admin-panel admin-approval-actions"><div class="admin-panel-heading"><div><span>Decision</span><h2>Review this profile</h2></div><strong>Code from the last 30 minutes</strong></div>
        <p>The member is notified in the app and by email. Every decision is added to the audit history. After each decision the profile that has waited longest opens next.</p>
        <div class="admin-approval-decisions">
          <form id="admin-approval-approve" class="admin-form"><button type="submit" class="admin-approve-button" ${profile.review_status === 'approved' ? 'disabled' : ''}>Approve profile</button></form>
          <details class="admin-action-box"><summary>Request changes</summary><form id="admin-approval-changes" class="admin-form"><fieldset><legend>What needs to change?</legend>${reasonBoxes(REVIEW_CHANGE_REASONS, 'reason')}</fieldset><label class="admin-form-wide">Note to the member<textarea name="note" maxlength="2000" placeholder="For example: please use a clear photo of your face, without a logo."></textarea></label><button type="submit">Send change request</button></form></details>
          <details class="admin-action-box"><summary>Decline</summary><form id="admin-approval-reject" class="admin-form"><label>Reason<select name="reason" required><option value="">Choose a reason</option>${REVIEW_REJECT_REASONS.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('')}</select></label><label class="admin-form-wide">Note to the member (required)<textarea name="note" minlength="10" maxlength="2000" required placeholder="Explain the decision in plain words."></textarea></label><button type="submit" class="admin-danger-button">Decline profile</button></form></details>
        </div>
      </article>` : ''}
      <article class="admin-panel"><div class="admin-panel-heading"><div><span>History</span><h2>Review events</h2></div><strong>${esc(String((detail.history || []).length))}</strong></div>${(detail.history || []).length ? `<div class="admin-timeline">${detail.history.map((event) => `<article><span aria-hidden="true"></span><div><strong>${esc(safeKeyLabel(event.event_type))}</strong><small>${esc(compactAdminValue(event.created_at))} · ${esc(event.actor)}</small>${(event.reasons || []).length ? `<p>${esc(event.reasons.map(reviewReasonLabel).join(', '))}</p>` : ''}${event.note ? `<p>${esc(event.note)}</p>` : ''}</div></article>`).join('')}</div>` : emptyState('No review events', 'Submissions and decisions will appear here.')}</article>
    </section>
  </section>`;
}

function renderSearch(rows, route, esc) {
  if (route.query.length < 2) return emptyState('Search the control center', 'Enter at least two characters. Results are permission-scoped and paginated.');
  if (!rows.length) return emptyState('No permitted matches', 'No matching record is visible to this administrator role.');
  return `<section class="admin-search-results">${rows.map((row) => `<a href="${esc(row.destination)}" data-admin-route="${esc(row.destination)}"><span class="admin-resource-tag">${esc(row.resource_type)}</span><div><strong>${esc(row.title)}</strong><small>${esc(row.subtitle || '')}</small></div><span class="admin-status ${statusClass(row.status)}">${esc(safeKeyLabel(row.status))}</span><span>Open →</span></a>`).join('')}</section>`;
}

function renderSystem(payload, esc) {
  const summary = Object.entries(payload || {}).filter(([key]) => key !== 'recent_events');
  return `<section class="admin-system-grid">${summary.map(([key, value]) => `<article><span>${esc(safeKeyLabel(key))}</span><strong>${esc(compactAdminValue(value))}</strong></article>`).join('')}</section><article class="admin-panel"><div class="admin-panel-heading"><div><span>Service signals</span><h2>Recent health events</h2></div></div>${(payload.recent_events || []).length ? `<div class="admin-record-stack">${payload.recent_events.map((event) => `<article><div><strong>${esc(event.component)}</strong><small>${esc(event.safe_message || 'No public detail')}</small></div><span class="admin-status ${statusClass(event.status)}">${esc(event.status)}</span><time>${esc(compactAdminValue(event.observed_at))}</time></article>`).join('')}</div>` : emptyState('No health events', 'All services are reporting normally. New health events will appear here.')}</article>`;
}

function renderCredits(payload, route, permissions, esc, currentUserId = null) {
  const entries = payload?.rows || [];
  const pending = payload?.pending_requests || [];
  const canIssue = permissions.includes('credits.issue');
  const canApprove = permissions.includes('credits.approve');
  return `<section class="admin-detail-stack">
    ${canIssue ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Immutable ledger</span><h2>Issue a controlled credit</h2></div><strong>Recent MFA required</strong></div><p>Application credits are GoSparks. Monetary credit amounts are entered in minor currency units and never alter payment records.</p><form id="admin-credit-form" class="admin-form admin-credit-form"><label>User ID<input name="user_id" required pattern="[0-9a-fA-F\\-]{36}" placeholder="Authenticated user UUID"></label><label>Credit type<select name="credit_type"><option value="application">GoSparks application credit</option><option value="promotional">Promotional monetary credit</option><option value="client_spending">Client spending credit</option><option value="financial_adjustment">Financial adjustment</option></select></label><label>Amount<input name="amount" type="number" min="1" step="1" required></label><label>Currency<input name="currency" minlength="3" maxlength="3" pattern="[A-Za-z]{3}" placeholder="USD (not used for GoSparks)"></label><label>Reason code<input name="reason_code" value="service_adjustment" pattern="[a-z0-9._\\-]+" required></label><label>Expires (optional)<input name="expires_at" type="datetime-local"></label><label class="admin-form-wide">Internal note<textarea name="internal_note" maxlength="10000" placeholder="Non-secret operational context"></textarea></label><button type="submit">Submit credit request</button></form></article>` : ''}
    <article class="admin-panel"><div class="admin-panel-heading"><div><span>Two-person control</span><h2>Pending approvals</h2></div><strong>${esc(String(pending.length))}</strong></div>${pending.length ? `<div class="admin-record-stack">${pending.map((request) => `<article data-row-label="${esc(safeKeyLabel(request.credit_type))} credit"><div><strong>${esc(safeKeyLabel(request.credit_type))} · ${esc(adminFieldValue('amount', request))}</strong><small>${(() => { const label = referenceLabel('user_id', request.user_id, activeLabels); const href = referenceDestination('user_id', request.user_id); return `<a href="${esc(href)}" data-admin-route="${esc(href)}">${esc(label?.text || `Account ${String(request.user_id).slice(0, 8)}`)}</a>`; })()} · ${esc(request.reason_code)}</small></div><span class="admin-status warning">Pending</span>${canApprove ? (request.requested_by_user_id && request.requested_by_user_id === currentUserId ? '<small class="admin-waiting-note">Waiting for another administrator</small>' : `<button type="button" data-credit-approve="${esc(request.id)}">Approve</button>`) : ''}</article>`).join('')}</div>` : emptyState('No pending approvals', 'High-value credit requests awaiting a different authorized administrator will appear here.')}</article>
    <article class="admin-panel"><div class="admin-panel-heading"><div><span>Permanent record</span><h2>Credit history</h2></div><strong>${esc(String(payload?.total || 0))} entries</strong></div>${entries.length ? `<div class="admin-resource-list">${entries.map((entry) => `<article class="admin-resource-row"><div class="admin-resource-id"><span>${esc(adminEnumLabel(entry.credit_type))}</span><code title="${esc(entry.id)}">${esc(String(entry.id).slice(0, 8))}</code></div><dl>${SECTION_FIELDS.credits.map((field) => `<div><dt>${esc(adminFieldLabel(field))}</dt><dd>${adminFieldMarkup(field, entry, esc)}</dd></div>`).join('')}</dl>${canIssue && !entry.reversal_of_entry_id ? `<details class="admin-action-box admin-confirm-box"><summary>Create reversal…</summary><p>Adds a balancing entry that takes ${esc(adminFieldValue('amount', entry))} back. The original entry stays in the history and the member is told. You give the reason next.</p><button type="button" class="admin-danger-button" data-credit-reverse="${esc(entry.id)}">Confirm reversal</button></details>` : ''}</article>`).join('')}</div>${pagination(route, Number(payload?.total || 0), esc)}` : emptyState('No credit history', 'Credit adjustments appear here once they are approved and posted.')}</article>
  </section>`;
}

function renderDisputeDetail(detail, permissions, esc) {
  if (!detail?.dispute) return emptyState('Dispute unavailable', 'This case does not exist or is outside your permission scope.');
  const dispute = detail.dispute;
  const contract = detail.contract || {};
  const canManage = permissions.includes('trust.manage');
  const transitions = adminDisputeTransitions(dispute.status);
  const assignees = detail.eligible_assignees || [];
  return `<section class="admin-detail-stack admin-dispute-detail">
    <article class="admin-panel"><a href="${esc(adminCanonicalPath('disputes'))}" data-admin-route="${esc(adminCanonicalPath('disputes'))}">← Dispute queue</a><div class="admin-panel-heading"><div><span>${esc(adminEnumLabel(dispute.category))}</span><h2>${esc(contract.title || 'Contract dispute')}</h2></div><span class="admin-status ${statusClass(dispute.status)}">${esc(safeKeyLabel(dispute.status))}</span></div><p>${esc(dispute.reason)}</p><dl class="admin-case-facts">${[['Case reference', 'id'], ['Contract', 'contract_id'], ['Milestone', 'milestone_id'], ['Opened by', 'opened_by_user_id'], ['Assigned to', 'assigned_admin_user_id'], ['Opened', 'created_at'], ['Last updated', 'updated_at']].map(([label, field]) => `<div><dt>${esc(label)}</dt><dd>${field === 'id' ? `<code title="${esc(dispute.id)}">${esc(String(dispute.id).slice(0, 8))}</code>` : adminFieldMarkup(field, dispute, esc)}</dd></div>`).join('')}</dl>${(detail.participants || []).length ? `<section class="admin-mini-metrics">${detail.participants.map((person) => `<div><strong>${esc(person.display_name || 'Account')}</strong><span>${esc(safeKeyLabel(person.role))} · ${esc(safeKeyLabel(person.account_status))}</span></div>`).join('')}</section>` : ''}</article>
    ${canManage ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Audited workflow</span><h2>Assignment and resolution</h2></div><strong>Recent MFA required</strong></div><div class="admin-case-actions"><form id="admin-dispute-assignment" class="admin-form"><label>Eligible administrator<select name="admin_user_id" required><option value="">Choose an administrator</option>${assignees.map((admin) => `<option value="${esc(admin.user_id)}" ${admin.user_id === dispute.assigned_admin_user_id ? 'selected' : ''}>${esc(admin.display_name || String(admin.user_id).slice(0, 8))} · ${esc(adminRoleLabel(admin.role_key))}</option>`).join('')}</select></label><button type="submit">Assign case</button></form>${transitions.length ? `<form id="admin-dispute-transition" class="admin-form"><label>Next legal status<select name="status">${transitions.map((status) => `<option value="${esc(status)}">${esc(safeKeyLabel(status))}</option>`).join('')}</select></label><label>Public note<textarea name="public_note" maxlength="2000"></textarea></label><label>Internal resolution note<textarea name="internal_note" minlength="10" maxlength="10000" required></textarea></label><label>Resolution action (when applicable)<input name="resolution_action" maxlength="500"></label>${contract.status === 'disputed' ? `<label>Contract after resolution<select name="contract_outcome"><option value="restore">Lift the hold (contract continues as before)</option><option value="completed">Mark contract completed</option><option value="cancelled">Cancel contract</option></select><small>Applies when the case is resolved or cancelled and no other dispute on this contract is open. Funds never move automatically.</small></label>` : ''}<button type="submit">Update dispute status</button></form>` : '<p>This case has no further legal state transition.</p>'}</div></article>` : ''}
    ${canManage && contract.id && contract.status === 'disputed' && /^(resolved_|closed$|cancelled$)/.test(dispute.status) ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Contract outcome</span><h2>The contract is still on dispute hold</h2></div><strong>Recent MFA required</strong></div><p>The case is ${esc(safeKeyLabel(dispute.status).toLowerCase())}, but the contract is still held — another dispute on it may be open, or the hold came from a payment chargeback. Once no dispute is open, apply the outcome so both participants can continue or close it. Funds never move automatically.</p><div class="admin-row-actions"><button type="button" data-dispute-contract-state="active">Return contract to active</button><button type="button" data-dispute-contract-state="completed">Mark contract completed</button><button type="button" data-dispute-contract-state="cancelled">Cancel contract</button></div></article>` : ''}
    <article class="admin-panel"><div class="admin-panel-heading"><div><span>Case chronology</span><h2>Events</h2></div><strong>${esc(String((detail.events || []).length))}</strong></div>${(detail.events || []).length ? `<div class="admin-timeline">${detail.events.map((event) => `<article><span aria-hidden="true"></span><div><strong>${esc(safeKeyLabel(event.event_type))}</strong><small>${esc(compactAdminValue(event.created_at))}</small><p>${esc(event.public_note || event.internal_note || 'Recorded case event')}</p>${event.from_status || event.to_status ? `<small>${esc(safeKeyLabel(event.from_status || 'start'))} → ${esc(safeKeyLabel(event.to_status || 'current'))}</small>` : ''}</div></article>`).join('')}</div>` : emptyState('No case events', 'Case history will appear as participants and administrators act.')}</article>
    <section class="admin-detail-grid"><article class="admin-panel"><div class="admin-panel-heading"><div><span>Case messages</span><h2>Participant record</h2></div></div>${(detail.messages || []).length ? `<div class="admin-record-stack">${detail.messages.map((message) => `<article><div><strong>${message.is_internal ? 'Internal note' : `User ${esc(String(message.sender_user_id).slice(0, 8))}…`}</strong><p>${esc(message.message)}</p></div><time>${esc(compactAdminValue(message.created_at))}</time></article>`).join('')}</div>` : emptyState('No dispute messages', 'No participant messages have been recorded for this case.')}</article><article class="admin-panel"><div class="admin-panel-heading"><div><span>Evidence metadata</span><h2>Submitted files</h2></div></div>${(detail.evidence || []).length ? `<div class="admin-record-stack">${detail.evidence.map((item) => `<article><div><strong>${esc(item.file_name)}</strong><small>${esc(item.content_type)} · ${esc(String(item.size_bytes))} bytes</small><p>${esc(item.description || '')}</p></div><time>${esc(compactAdminValue(item.created_at))}</time></article>`).join('')}</div>` : emptyState('No evidence', 'Evidence filenames and safe metadata will appear here; storage paths remain protected.')}</article></section>
  </section>`;
}

function renderFeatureFlags(payload, route, permissions, esc) {
  const createForm = permissions.includes('feature_flags.manage')
    ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Audited change</span><h2>Create flag</h2></div><strong>Recent MFA required</strong></div><p>You give a reason when you create the flag; it is recorded in the audit history. Keys use lowercase letters, numbers, dots, dashes or underscores.</p><form id="admin-flag-create" class="admin-form"><label>Key<input name="flag_key" required maxlength="80" pattern="[a-z0-9]+(?:[._][a-z0-9]+|-[a-z0-9]+)*" placeholder="new_checkout_flow"></label><label class="admin-form-wide">Description<textarea name="description" required minlength="5" maxlength="500" placeholder="What the flag controls and who it affects"></textarea></label><label class="admin-checkbox"><input type="checkbox" name="enabled"> Enabled when created</label><button type="submit">Create flag</button></form></article>`
    : '';
  return `<section class="admin-detail-stack">${createForm}${renderResourceRows('feature-flags', payload, route, permissions, esc)}</section>`;
}

function renderResourceRows(section, payload, route, permissions, esc) {
  const rows = payload?.rows || [];
  if (!rows.length) return emptyState(`No ${safeKeyLabel(section).toLowerCase()} found`, 'Adjust the filters or wait for new platform activity.');
  const fields = SECTION_FIELDS[section] || [];
  const canManage = permissions.includes(MANAGE_PERMISSIONS[section]);
  return `<section class="admin-resource-list">${rows.map((row) => {
    const id = rowIdentity(row);
    const actions = canManage ? resourceActionOptions(section, row) : [];
    const label = row.title || row.name || row.subject || row.reference_code || row.flag_key || row.key || `${safeKeyLabel(section.replace(/s$/, ''))} ${String(id).slice(0, 8)}`;
    return `<article class="admin-resource-row" data-row-label="${esc(label)}" ${route.selected === id ? 'data-selected="true"' : ''}>
      <div class="admin-resource-id"><span>${esc(safeKeyLabel(section.replace(/s$/, '')))}</span><code title="${esc(id)}">${esc(UUID_PATTERN.test(String(id)) ? String(id).slice(0, 8) : String(id || 'record').slice(0, 24))}</code></div>
      <dl>${fields.map((field) => `<div><dt>${esc(adminFieldLabel(field))}</dt><dd class="${field === 'status' || field.endsWith('_status') ? `admin-status ${statusClass(row[field])}` : ''}">${adminFieldMarkup(field, row, esc)}</dd></div>`).join('')}</dl>
      ${actions.length ? `<div class="admin-row-actions">${actions.map(([action, label]) => `<button type="button" data-resource-action="${esc(action)}" data-resource-id="${esc(id)}">${esc(label)}</button>`).join('')}</div>` : ''}
      ${section === 'reports' && canManage && !['resolved','dismissed'].includes(row.status) ? `<div class="admin-row-actions"><button type="button" data-report-action="${row.status === 'submitted' ? 'triaged' : row.status === 'triaged' ? 'investigating' : 'resolved'}" data-resource-id="${esc(id)}">Advance case</button><button type="button" data-report-action="dismissed" data-resource-id="${esc(id)}">Dismiss</button></div>` : ''}
      ${section === 'disputes' ? `<a href="${esc(adminCanonicalPath('disputes', id))}" data-admin-route="${esc(adminCanonicalPath('disputes', id))}">Open dispute case →</a>` : ''}
      ${section === 'support' && permissions.includes('communications.case_read') ? `<button type="button" data-support-view="${esc(id)}">Open case-bound messages</button>` : ''}
      ${section === 'support' ? `${row.user_id ? `<a href="${esc(adminCanonicalPath('users', row.user_id))}" data-admin-route="${esc(adminCanonicalPath('users', row.user_id))}">Open the member's account →</a>` : ''}${lazyNotesMarkup('support_request', id, esc)}` : ''}
      ${section === 'feature-flags' && canManage ? `<button type="button" data-feature-flag="${esc(row.flag_key)}" data-enabled="${row.enabled ? 'false' : 'true'}">${row.enabled ? 'Disable' : 'Enable'}</button>` : ''}
      ${section === 'settings' && canManage ? `<details class="admin-inline-editor"><summary>Edit value</summary><form data-setting-form="${esc(row.key)}"><textarea name="value">${esc(JSON.stringify(row.value, null, 2))}</textarea><button>Save setting</button></form></details>` : ''}
    </article>`;
  }).join('')}</section>${pagination(route, Number(payload.total || 0), esc)}`;
}

function emptyState(title, body) {
  return `<div class="admin-empty"><span aria-hidden="true">◇</span><h2>${title}</h2><p>${body}</p></div>`;
}

function pagination(route, total, esc) {
  if (total <= PAGE_SIZE && route.page === 1) return '';
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return `<nav class="admin-pagination" aria-label="Results pagination"><button type="button" data-admin-page="${route.page - 1}" ${route.page <= 1 ? 'disabled' : ''}>← Previous</button><span>Page ${esc(String(route.page))} of ${esc(String(maxPage))}</span><button type="button" data-admin-page="${route.page + 1}" ${route.page >= maxPage ? 'disabled' : ''}>Next →</button></nav>`;
}

function navMarkup(context, route, esc, badges = {}) {
  const permitted = permittedAdminSections(context.permissions || []);
  const badge = (key) => {
    const entry = badges[key];
    if (!entry) return '';
    return `<span class="admin-nav-badge ${entry.overdue ? 'is-overdue' : ''}" aria-label="${esc(String(entry.count))} waiting${entry.overdue ? ', some overdue' : ''}">${esc(String(entry.count > 99 ? '99+' : entry.count))}</span>`;
  };
  return ADMIN_NAV_GROUPS.map(([group, label]) => {
    const items = permitted.filter((item) => item.group === group);
    if (!items.length) return '';
    return `<section><h2>${esc(label)}</h2>${items.map((item) => `<a href="${esc(adminCanonicalPath(item.key))}" data-admin-route="${esc(adminCanonicalPath(item.key))}" class="${route.section === item.key ? 'active' : ''}" aria-current="${route.section === item.key ? 'page' : 'false'}"><span aria-hidden="true">${esc(item.icon)}</span><strong>${esc(item.label)}</strong>${badge(item.key)}</a>`).join('')}</section>`;
  }).join('');
}

function filterMarkup(route, esc) {
  if (route.section === 'overview' || route.id || route.section === 'system' || route.section === 'companies' || route.section === 'account-requests' || route.section === 'enquiries' || route.section === 'reports' || route.section === 'approvals' || route.section === 'financials' || route.section === 'beta-invites' || ACCESS_SECTIONS.has(route.section)) return '';
  if (route.section === 'audit' && route.params?.view !== 'raw') return '';
  const options = SECTION_STATUS_OPTIONS[route.section];
  const isPeople = ['users', 'clients', 'freelancers'].includes(route.section);
  const statusControl = options
    ? `<select name="status"><option value="">Any status</option>${options.map((value) => `<option value="${esc(value)}" ${route.status === value ? 'selected' : ''}>${esc(adminEnumLabel(value))}</option>`).join('')}</select>`
    : isPeople
      ? `<select name="status"><option value="">Any status</option>${[['active', 'Active account'], ['pending', 'Account pending'], ['suspended', 'Suspended'], ['deactivated', 'Deactivated'], ['changes_requested', 'Profile changes requested'], ['rejected', 'Profile not approved'], ['approved', 'Profile approved']].map(([value, label]) => `<option value="${esc(value)}" ${route.status === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`
      : `<input name="status" value="${esc(route.status || '')}" placeholder="Any status">`;
  return `<form class="admin-filterbar" id="admin-filter-form" role="search"><label><span>Search this view</span><input name="q" value="${esc(route.query)}" placeholder="${isPeople ? 'Name, email or company' : 'Name, reference, or ID'}"></label><label><span>Status</span>${statusControl}</label><button type="submit">Apply filters</button><a href="${esc(adminCanonicalPath(route.section))}" data-admin-route="${esc(adminCanonicalPath(route.section))}">Clear</a></form>`;
}

export function adminControlMarkup({ route, view, esc }) {
  const definition = adminSectionDefinition(route.section) || ADMIN_SECTIONS[0];
  const context = view.context;
  const permissions = context.permissions || [];
  activeLabels = view.payload?.labels || {};
  let content;
  if (route.section === 'overview') content = renderOverview(view.payload, esc);
  else if (route.section === 'audit' && route.params?.view !== 'raw') content = renderActivityFeed(view.payload, route, esc);
  else if (route.section === 'approvals' && route.id) content = renderApprovalDetail(view.payload, permissions, esc);
  else if (route.section === 'approvals') content = renderApprovalsQueue(view.payload, route, esc);
  else if (route.section === 'search') content = renderSearch(view.payload || [], route, esc);
  else if (['users', 'clients', 'freelancers'].includes(route.section) && route.id) content = renderUserDetail(view.payload, route, permissions, esc);
  else if (['users', 'clients', 'freelancers'].includes(route.section)) content = renderUserDirectory(view.payload || [], route, esc);
  else if (route.section === 'disputes' && route.id) content = renderDisputeDetail(view.payload, permissions, esc);
  else if (route.section === 'financials') content = renderFinancials({ route, view: view.payload, permissions, esc });
  else if (route.section === 'system') content = `${renderDelivery(view.payload?.delivery, route, esc)}${renderSystem(view.payload, esc)}`;
  else if (route.section === 'companies' && !route.id) content = renderCompanies(view.payload, route, esc);
  else if (route.section === 'account-requests') content = renderAccountRequests(view.payload, route, esc);
  else if (route.section === 'enquiries') content = renderEnquiries(view.payload, route, permissions, esc);
  else if (route.section === 'reports' && !route.id) content = renderSafetyReports(view.payload, route, esc);
  else if (route.section === 'credits') content = renderCredits(view.payload, route, permissions, esc, context.user_id);
  else if (route.section === 'feature-flags') content = renderFeatureFlags(view.payload, route, permissions, esc);
  else if (ACCESS_SECTIONS.has(route.section)) content = renderAdminAccessSection(route, view.payload, esc);
  else if (FOUNDING_SECTIONS.has(route.section)) content = renderFoundingSection(route, view.payload, esc);
  else content = renderResourceRows(route.section, view.payload, route, permissions, esc);

  const detailTitle = route.section === 'financials' ? 'Financials' : route.section === 'disputes' ? 'Dispute case' : route.section === 'approvals' ? 'Profile review' : 'User 360';
  return `<section class="admin-control" data-admin-section="${esc(route.section)}">
    <button class="admin-sidebar-toggle" id="admin-sidebar-toggle" type="button" aria-controls="admin-sidebar" aria-expanded="true"><span aria-hidden="true">☰</span><span>Navigation</span></button>
    <aside class="admin-sidebar" id="admin-sidebar"><div class="admin-sidebar-brand"><span>GW</span><div><strong>Control Center</strong><small>Protected operations</small></div></div><nav aria-label="Administrator control center">${navMarkup(context, route, esc, navBadgeCounts(view.triage || {}))}</nav><footer><strong>${esc(adminRoleLabel(context.role))}</strong><small>${context.aal === 'aal2' ? 'Authenticator verified' : 'Authenticator required'} · ${context.recent_mfa ? 'recently confirmed' : 'confirm again for sensitive areas'}</small></footer></aside>
    <main class="admin-main">
      <header class="admin-commandbar"><form id="admin-global-search"><label><span class="sr-only">Search the control center</span><input name="q" value="${route.section === 'search' ? esc(route.query) : ''}" placeholder="Search people, jobs, contracts, cases, or references" minlength="2"></label><button type="submit">Search</button></form><div class="admin-commandbar-status"><span class="admin-live-indicator" id="admin-live-indicator" role="status" aria-live="polite" data-live-status="connecting">Connecting…</span><button type="button" class="admin-live-refresh" id="admin-live-refresh" hidden>Refresh now</button><span class="admin-status ${context.recent_mfa ? 'positive' : 'warning'}">${context.recent_mfa ? 'Identity confirmed' : 'Code needed for sensitive areas'}</span></div></header>
      <section class="admin-page-heading"><div><span>${esc(definition.group)}</span><h1>${esc(route.id ? detailTitle : definition.label)}</h1><p>${esc(route.id && route.section !== 'financials' ? 'Everything recorded about this record, with the actions your role allows. Every change is written to the audit history.' : (SECTION_INTROS[route.section] || 'Search, filter and act on live marketplace records. Every change is written to the audit history.'))}</p></div></section>
      ${filterMarkup(route, esc)}
      <section class="admin-page-content">${content}</section>
    </main>
  </section>`;
}

// Every audited action asks for its reason in a dialog opened by the button
// that was pressed, so the reason is written next to the action it explains.
function askReason(title, detail = '', confirm = 'Confirm', danger = false) {
  return requestActionReason({ title, detail, confirm, danger });
}

const DANGER_ACTIONS = new Set(['hide', 'close', 'pause', 'void', 'reject', 'dismissed', 'deactivate', 'reset_verification']);

function rowLabel(element) {
  return element?.closest('[data-row-label]')?.dataset.rowLabel || '';
}

function idempotencyKey(prefix) {
  return `${prefix}:${crypto.randomUUID()}`;
}

function resourceRpcName(section) {
  return ({ companies: 'company', jobs: 'job', contracts: 'contract', 'work-diaries': 'work-diary', messages: 'message-report', support: 'support', content: 'content' })[section] || '';
}

export function bindAdminControl({ route, view, supabase, onNavigate, onReload, onHighRisk, onError, onNotice, esc }) {
  // On narrow screens the sidebar is a drawer over the content, so every
  // render starts with it closed; the toggle (or Escape) opens and closes it.
  const sidebarControl = document.querySelector('.admin-control');
  const sidebarToggle = document.querySelector('#admin-sidebar-toggle');
  const setSidebarCollapsed = (collapsed) => {
    sidebarControl?.classList.toggle('sidebar-collapsed', collapsed);
    sidebarToggle?.setAttribute('aria-expanded', String(!collapsed));
  };
  if (globalThis.matchMedia?.('(max-width: 880px)').matches) setSidebarCollapsed(true);
  sidebarToggle?.addEventListener('click', () => {
    setSidebarCollapsed(!sidebarControl?.classList.contains('sidebar-collapsed'));
  });
  sidebarControl?.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || sidebarControl.classList.contains('sidebar-collapsed')) return;
    if (!globalThis.matchMedia?.('(max-width: 880px)').matches) return;
    setSidebarCollapsed(true);
    sidebarToggle?.focus();
  });
  document.querySelectorAll('[data-admin-route]').forEach((element) => element.addEventListener('click', (event) => {
    event.preventDefault();
    onNavigate(element.dataset.adminRoute || element.getAttribute('href'));
  }));
  document.querySelector('#admin-global-search')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('q') || '').trim();
    if (query.length < 2) return onError('Enter at least two characters to search.');
    onNavigate(adminCanonicalPath('search', null, { q: query }));
  });
  bindUserFinder({ onNavigate, onError });
  document.querySelector('#admin-filter-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onNavigate(adminCanonicalPath(route.section, null, { q: form.get('q'), status: form.get('status') }));
  });
  if (route.section === 'account-requests') {
    bindAccountRequests({ view, supabase, onReload, onHighRisk, onNotice, onError });
    return;
  }
  if (route.section === 'enquiries') {
    bindNotes({ supabase, permissions: view.context?.permissions || [], onHighRisk, onReload, onNotice, onError, esc });
    bindEnquiries({ view, supabase, onNavigate, onReload, onHighRisk, onNotice, onError });
    return;
  }
  if (route.section === 'reports' && !route.id) {
    bindSafetyReports({ view, supabase, onReload, onHighRisk, onNotice });
    return;
  }
  if (route.section === 'companies' && !route.id) {
    bindCompanies({ route, view, supabase, onNavigate, onReload, onHighRisk, onNotice, onError });
    return;
  }
  if (route.section === 'system') bindDelivery({ route, view, supabase, onNavigate, onReload, onHighRisk, onNotice, onError });
  if (route.section === 'financials') {
    bindFinancials({ route, view: view.payload, supabase, onNavigate, onReload, onHighRisk, onError, onNotice, esc });
  }
  document.querySelectorAll('[data-admin-page]').forEach((button) => button.addEventListener('click', () => {
    onNavigate(adminCanonicalPath(route.section, null, { q: route.query, status: route.status, role: route.role, page: button.dataset.adminPage }));
  }));

  if (FOUNDING_SECTIONS.has(route.section)) {
    bindFoundingSection({ supabase, onReload, onHighRisk, onError, onNotice });
    return;
  }
  if (ACCESS_SECTIONS.has(route.section)) {
    bindAdminAccessSection({ route, view, supabase, onNavigate, onReload, onHighRisk, onError, onNotice, esc, reason: () => askReason('Confirm this change', 'Administrator access changes are recorded in the audit history.') });
    return;
  }

  const permissions = view.context?.permissions || [];
  bindNotes({ supabase, permissions, onHighRisk, onReload, onNotice, onError, esc });
  if (['users', 'clients', 'freelancers'].includes(route.section) && route.id) {
    bindUser360({ route, view, supabase, onReload, onHighRisk, onNotice, onError });
  }
  if (route.section === 'audit') bindActivityFeed({ route, onNavigate });

  // After a decision, open the profile that has waited longest (the queue is
  // oldest first), so a reviewer can work through it without going back.
  const reviewProfile = (decision, reasons, note, message) => {
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_review_profile', { p_user_id: route.id, p_decision: decision, p_reasons: reasons, p_note: note }));
      const next = await supabase.rpc('admin_profile_review_queue', { p_status: 'pending', p_role: null, p_limit: 2, p_offset: 0 });
      const nextRow = (next.data?.rows || []).find((row) => row.user_id !== route.id);
      if (nextRow) {
        onNotice(`${message} Showing the next profile waiting longest.`);
        onNavigate(adminCanonicalPath('approvals', nextRow.user_id));
        return;
      }
      onNotice(`${message} The approvals queue is clear.`);
      onNavigate(adminCanonicalPath('approvals'));
    }, 'standard');
  };
  document.querySelector('#admin-approval-approve')?.addEventListener('submit', (event) => {
    event.preventDefault();
    reviewProfile('approve', [], '', 'Profile approved. The member has been notified.');
  });
  document.querySelector('#admin-approval-changes')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reasons = form.getAll('reason').map(String);
    const note = String(form.get('note') || '').trim();
    if (!reasons.length) return onError('Choose at least one thing the member needs to change.');
    if (reasons.includes('other') && note.length < 10) return onError('Add a note of at least 10 characters when you choose “Other”.');
    reviewProfile('request_changes', reasons, note, 'Change request sent. The member has been notified.');
  });
  document.querySelector('#admin-approval-reject')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') || '');
    const note = String(form.get('note') || '').trim();
    if (!reason) return onError('Choose a reason for declining this profile.');
    if (note.length < 10) return onError('Add a note of at least 10 characters for the member.');
    reviewProfile('reject', [reason], note, 'Profile declined. The member has been notified.');
  });

  document.querySelectorAll('[data-resource-action]').forEach((button) => button.addEventListener('click', async () => {
    const resource = resourceRpcName(route.section); if (!resource) return;
    const label = button.textContent.trim();
    const reason = await askReason(label, rowLabel(button), label, DANGER_ACTIONS.has(button.dataset.resourceAction)); if (!reason) return;
    void onHighRisk(async () => {
      const result = await supabase.rpc('admin_resource_action', { p_resource: resource, p_resource_id: button.dataset.resourceId, p_action: button.dataset.resourceAction, p_reason: reason });
      resultData(result); onNotice('Done. The change is live and recorded in the audit history.'); await onReload();
    });
  }));
  document.querySelectorAll('[data-report-action]').forEach((button) => button.addEventListener('click', async () => {
    const label = button.textContent.trim();
    const reason = await askReason(`${label}: safety report`, rowLabel(button), label, button.dataset.reportAction === 'dismissed'); if (!reason) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_update_user_report', { p_report_id: button.dataset.resourceId, p_status: button.dataset.reportAction, p_reason: reason }));
      onNotice('The report workflow was updated.'); await onReload();
    });
  }));
  document.querySelector('#admin-restriction-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') || '').trim();
    if (reason.length < 10) return onError('Enter a reason of at least 10 characters.');
    const expires = String(form.get('expires_at') || '').trim();
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_restrict_account', { p_user_id: form.get('user_id'), p_scope: form.get('scope'), p_reason_code: form.get('reason_code'), p_reason: reason, p_internal_note: form.get('internal_note'), p_expires_at: expires ? new Date(expires).toISOString() : null, p_member_message: String(form.get('member_message') || '').trim() || null }));
      onNotice('The restriction is active. The member was told in the app and by email.'); await onReload();
    });
  });
  document.querySelectorAll('button[data-release-restriction]').forEach((button) => button.addEventListener('click', async () => {
    const result = await requestActionReason({ title: `Release: ${button.dataset.scope || 'restriction'}`, detail: 'The member is told the restriction was lifted.', confirm: 'Release restriction', withMemberMessage: true });
    if (!result) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_release_account_restriction', { p_restriction_id: button.dataset.releaseRestriction, p_reason: result.reason, p_member_message: result.memberMessage || null }));
      onNotice('The restriction was released and the member was told.'); await onReload();
    });
  }));
  document.querySelector('#admin-flag-create')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const flagKey = String(form.get('flag_key') || '').trim().toLowerCase();
    const description = String(form.get('description') || '').trim();
    if (!/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(flagKey)) return onError('Use a lowercase flag key such as new_checkout_flow.');
    if (description.length < 5) return onError('Describe the flag in at least 5 characters.');
    const reason = await askReason('Create feature flag', flagKey, 'Create flag'); if (!reason) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_create_feature_flag', { p_flag_key: flagKey, p_description: description, p_enabled: form.get('enabled') === 'on', p_reason: reason }));
      onNotice(`The feature flag ${flagKey} was created and audited.`); await onReload();
    });
  });
  document.querySelectorAll('[data-feature-flag]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await askReason(`${button.textContent.trim()} ${button.dataset.featureFlag}`, 'The change applies to everyone immediately.', button.textContent.trim(), button.dataset.enabled !== 'true'); if (!reason) return;
    const row = (view.payload.rows || []).find((item) => item.flag_key === button.dataset.featureFlag);
    void onHighRisk(async () => { resultData(await supabase.rpc('admin_update_feature_flag', { p_flag_key: button.dataset.featureFlag, p_enabled: button.dataset.enabled === 'true', p_configuration: row?.configuration || {}, p_reason: reason })); onNotice('The feature flag was updated and audited.'); await onReload(); });
  }));
  document.querySelectorAll('[data-setting-form]').forEach((formElement) => formElement.addEventListener('submit', async (event) => {
    event.preventDefault();
    let value; try { value = JSON.parse(String(new FormData(formElement).get('value'))); } catch { return onError('Enter a valid JSON value.'); }
    const row = (view.payload.rows || []).find((item) => item.key === formElement.dataset.settingForm);
    const reason = await askReason(`Change ${row?.key || 'setting'}`, 'The change applies to everyone immediately.', 'Save setting'); if (!reason) return;
    void onHighRisk(async () => { resultData(await supabase.rpc('admin_update_platform_setting', { p_key: row.key, p_value: value, p_description: row.description, p_is_public: row.is_public, p_reason: reason })); onNotice('The platform setting was updated and audited.'); await onReload(); });
  }));
  document.querySelector('#admin-credit-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = Number(form.get('amount'));
    if (!Number.isSafeInteger(amount) || amount <= 0) return onError('Enter a positive whole-number credit amount.');
    const creditType = String(form.get('credit_type') || '');
    const currency = String(form.get('currency') || '').trim().toUpperCase();
    if (creditType !== 'application' && !/^[A-Z]{3}$/.test(currency)) return onError('Enter a three-letter currency for monetary credits.');
    const expires = String(form.get('expires_at') || '').trim();
    const userId = String(form.get('user_id') || '').trim();
    const lookup = await supabase.rpc('admin_reference_labels', { p_user_ids: [userId], p_contract_ids: [], p_job_ids: [], p_milestone_ids: [] });
    const label = lookup.error ? null : referenceLabel('user_id', userId, lookup.data);
    const member = label && (label.secondary && label.secondary !== label.text ? `${label.text} (${label.secondary})` : label.text);
    if (!member) return onError('No member account has that user ID. Copy it from the member’s profile in People.');
    const reason = await askReason('Issue credit', `${creditType === 'application' ? goSparksLabel(amount) : `${amount} ${currency}`} to ${member}`, 'Issue credit'); if (!reason) return;
    void onHighRisk(async () => {
      const response = resultData(await supabase.rpc('admin_issue_credit', {
        p_user_id: form.get('user_id'),
        p_credit_type: creditType,
        p_amount: amount,
        p_currency: creditType === 'application' ? null : currency,
        p_reason_code: String(form.get('reason_code') || '').trim().toLowerCase(),
        p_reason: reason,
        p_idempotency_key: idempotencyKey('admin-credit'),
        p_expires_at: expires ? new Date(expires).toISOString() : null,
        p_internal_note: form.get('internal_note'),
      }));
      onNotice(response?.approval_required
        ? 'The credit request is awaiting a different authorized approver.'
        : 'Credit posted. It now appears in the credit history.');
      await onReload();
    });
  });
  document.querySelectorAll('[data-credit-approve]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await askReason('Approve credit', rowLabel(button), 'Approve credit'); if (!reason) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_approve_credit', { p_request_id: button.dataset.creditApprove, p_reason: reason }));
      onNotice('Credit approved and posted to the account.'); await onReload();
    });
  }));
  document.querySelectorAll('[data-credit-reverse]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await askReason('Reverse credit', 'A balancing entry is added; the original stays in the history.', 'Create reversal', true); if (!reason) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_reverse_credit', {
        p_entry_id: button.dataset.creditReverse,
        p_reason: reason,
        p_idempotency_key: idempotencyKey('admin-credit-reversal'),
      }));
      onNotice('A balancing reversal was appended; the original entry remains unchanged.'); await onReload();
    });
  }));
  document.querySelector('#admin-dispute-assignment')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const adminUserId = String(new FormData(event.currentTarget).get('admin_user_id') || '');
    if (!adminUserId) return onError('Choose an eligible dispute administrator.');
    const reason = await askReason('Assign dispute', '', 'Assign case'); if (!reason) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_assign_dispute', {
        p_dispute_id: route.id, p_admin_user_id: adminUserId, p_reason: reason,
      }));
      onNotice('The dispute assignment was updated and audited.'); await onReload();
    });
  });
  document.querySelectorAll('[data-dispute-contract-state]').forEach((button) => button.addEventListener('click', async () => {
    const contractId = view.payload?.contract?.id;
    if (!contractId) return onError('The disputed contract could not be identified.');
    const reason = await askReason(button.textContent.trim(), 'Funds never move automatically.', button.textContent.trim(), button.dataset.disputeContractState === 'cancelled'); if (!reason) return;
    void onHighRisk(async () => {
      resultData(await supabase.rpc('change_contract_state', { p_contract_id: contractId, p_new_status: button.dataset.disputeContractState, p_reason: reason }));
      onNotice('The dispute outcome was applied to the contract.'); await onReload();
    });
  }));
  document.querySelector('#admin-dispute-transition')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const internalNote = String(form.get('internal_note') || '').trim();
    if (internalNote.length < 10) return onError('Enter an internal resolution note of at least 10 characters.');
    // The internal resolution note is the audit reason for a dispute transition.
    void onHighRisk(async () => {
      resultData(await supabase.rpc('admin_transition_dispute', {
        p_dispute_id: route.id,
        p_new_status: form.get('status'),
        p_public_note: form.get('public_note'),
        p_internal_note: internalNote,
        p_resolution_action: form.get('resolution_action') || null,
        p_contract_outcome: form.get('contract_outcome') || null,
      }));
      onNotice('The dispute moved through an approved state transition.'); await onReload();
    });
  });
  document.querySelectorAll('[data-support-view]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await askReason('Open case-bound messages', 'You will see only the conversation linked to this support case for 30 minutes.', 'Open messages'); if (!reason) return;
    void onHighRisk(async () => {
      const sessionId = resultData(await supabase.rpc('admin_open_support_view', { p_support_request_id: button.dataset.supportView, p_reason: reason }));
      const messages = resultData(await supabase.rpc('admin_support_case_messages', { p_session_id: sessionId, p_limit: 50, p_offset: 0 })) || [];
      const dialog = document.createElement('dialog'); dialog.className = 'admin-message-dialog';
      dialog.innerHTML = `<form method="dialog"><button aria-label="Close controlled message view">×</button></form><span>Case-bound support view</span><h2>Permitted conversation messages</h2><p>This audited view expires automatically. Attachments and unrelated conversations remain inaccessible.</p>${messages.length ? `<section>${messages.map((message) => `<article><strong>${esc(String(message.sender_user_id).slice(0, 8))}…</strong><p>${esc(message.message_body)}</p><time>${esc(compactAdminValue(message.sent_at))}</time></article>`).join('')}</section>` : emptyState('No linked messages', 'This support case does not reference a permitted conversation.')}`;
      document.body.append(dialog); dialog.addEventListener('close', () => dialog.remove()); dialog.showModal();
    });
  }));
}

export function renderAdminControlFailure({ context, error, esc }) {
  const allowed = context ? permittedAdminSections(context.permissions || []) : [];
  return `<section class="admin-control-failure"><span>Protected administration</span><h1>Access unavailable</h1><p>${esc(safeAdminControlError(error))}</p>${allowed.length ? `<a href="${esc(adminCanonicalPath(allowed[0].key))}" data-admin-route="${esc(adminCanonicalPath(allowed[0].key))}">Open an allowed section</a>` : '<a href="/app/admin/security">Review administrator security</a>'}</section>`;
}
