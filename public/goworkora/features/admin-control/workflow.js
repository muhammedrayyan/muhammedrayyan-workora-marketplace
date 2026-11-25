export const ADMIN_NAV_GROUPS = [
  ['command', 'Command'],
  ['people', 'People'],
  ['founding', 'Founding beta'],
  ['marketplace', 'Marketplace'],
  ['trust', 'Trust & support'],
  ['finance', 'Finance'],
  ['platform', 'Platform'],
];

export const ADMIN_SECTIONS = [
  { key: 'overview', label: 'Overview', group: 'command', permission: 'overview.read', icon: '⌂' },
  { key: 'search', label: 'Global search', group: 'command', permission: 'search.use', icon: '⌕' },
  { key: 'users', label: 'Users', group: 'people', permission: 'users.read', icon: '◎' },
  { key: 'clients', label: 'Clients', group: 'people', permission: 'users.read', icon: '◫' },
  { key: 'freelancers', label: 'Freelancers', group: 'people', permission: 'users.read', icon: '◇' },
  { key: 'approvals', label: 'Approvals', group: 'people', permission: 'users.review', icon: '✓' },
  { key: 'view-as', label: 'View as user', group: 'people', permission: 'users.view_as', icon: '◐' },
  { key: 'companies', label: 'Companies', group: 'people', permission: 'companies.read', icon: '▦' },
  { key: 'talent-requests', label: 'Talent requests', group: 'founding', permission: 'founding.read', icon: '✚' },
  { key: 'beta-invites', label: 'Beta invites', group: 'founding', permission: 'founding.read', icon: '✧' },
  { key: 'jobs', label: 'Jobs', group: 'marketplace', permission: 'marketplace.read', icon: '▤' },
  { key: 'proposals', label: 'Proposals', group: 'marketplace', permission: 'marketplace.read', icon: '◧' },
  { key: 'invitations', label: 'Invitations', group: 'marketplace', permission: 'marketplace.read', icon: '✉' },
  { key: 'contracts', label: 'Contracts', group: 'marketplace', permission: 'marketplace.read', icon: '▣' },
  { key: 'milestones', label: 'Milestones', group: 'marketplace', permission: 'marketplace.read', icon: '◆' },
  { key: 'deliverables', label: 'Deliverables', group: 'marketplace', permission: 'marketplace.read', icon: '◫' },
  { key: 'work-diaries', label: 'Work diaries', group: 'marketplace', permission: 'marketplace.read', icon: '◷' },
  { key: 'messages', label: 'Message reports', group: 'trust', permission: 'communications.report_manage', icon: '□' },
  { key: 'disputes', label: 'Disputes', group: 'trust', permission: 'trust.read', icon: '⚖' },
  { key: 'reports', label: 'Safety reports', group: 'trust', permission: 'trust.read', icon: '!' },
  { key: 'support', label: 'Support queue', group: 'trust', permission: 'support.read', icon: '?' },
  { key: 'financials', label: 'Financials', group: 'finance', permission: 'finance.read', icon: '∑' },
  { key: 'payments', label: 'Payments', group: 'finance', permission: 'finance.read', icon: '$' },
  { key: 'invoices', label: 'Invoices', group: 'finance', permission: 'finance.read', icon: '▧' },
  { key: 'credits', label: 'Credits', group: 'finance', permission: 'credits.read', icon: '✦' },
  { key: 'content', label: 'Content & taxonomy', group: 'platform', permission: 'content.read', icon: '✎' },
  { key: 'settings', label: 'Platform settings', group: 'platform', permission: 'settings.read', icon: '⚙' },
  { key: 'feature-flags', label: 'Feature flags', group: 'platform', permission: 'feature_flags.read', icon: '⚑' },
  { key: 'audit', label: 'Audit history', group: 'platform', permission: 'audit.read', icon: '◉' },
  { key: 'security', label: 'Security', group: 'platform', permission: 'overview.read', icon: '⌾' },
  { key: 'system', label: 'System health', group: 'platform', permission: 'system.read', icon: '⌁' },
  { key: 'admin-team', label: 'Admin team', group: 'platform', permission: 'admin_team.read', icon: '♜' },
  { key: 'roles', label: 'Roles & access', group: 'platform', permission: 'admin_team.read', icon: '⚿' },
];

export const ADMIN_SENSITIVE_SECTIONS = new Set([
  'financials', 'payments', 'transactions', 'invoices', 'credits', 'settings', 'feature-flags',
  'audit', 'security', 'admin-team', 'roles',
]);

export const ADMIN_RESOURCE_MAP = {
  companies: 'companies',
  jobs: 'jobs',
  proposals: 'proposals',
  invitations: 'invitations',
  contracts: 'contracts',
  milestones: 'milestones',
  deliverables: 'deliverables',
  'work-diaries': 'work-diaries',
  messages: 'messages',
  payments: 'payments',
  transactions: 'payments',
  invoices: 'invoices',
  credits: 'credits',
  disputes: 'disputes',
  reports: 'reports',
  support: 'support',
  content: 'content',
  settings: 'settings',
  'feature-flags': 'feature-flags',
  audit: 'audit',
  'admin-team': 'admin-team',
};

export function parseAdminControlRoute(hash = '#admin') {
  const raw = String(hash || '#admin').replace(/^#/, '');
  const [path, queryString = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const section = parts[0] === 'admin' ? (parts[1] || 'overview') : 'overview';
  const id = parts[2] && /^[0-9a-f-]{36}$/i.test(parts[2]) ? parts[2] : null;
  const query = new URLSearchParams(queryString);
  return {
    section,
    id,
    query: (query.get('q') || '').trim().slice(0, 180),
    status: (query.get('status') || '').trim().slice(0, 60) || null,
    selected: (query.get('selected') || '').trim().slice(0, 80) || null,
    role: ['client', 'freelancer'].includes(query.get('role')) ? query.get('role') : null,
    state: query.get('state') === 'inactive' ? 'inactive' : null,
    page: Math.max(1, Number.parseInt(query.get('page') || '1', 10) || 1),
    // Raw query values for sections with their own filters (Financials).
    params: Object.fromEntries(query),
  };
}

// The landing page an administrator sees first: the overview when their role
// allows it, otherwise the first section their role can open.
export function adminLandingSection(permissions = []) {
  const permitted = permittedAdminSections(permissions);
  return permitted.find((item) => item.key === 'overview')?.key || permitted[0]?.key || null;
}

export function adminSectionDefinition(section) {
  return ADMIN_SECTIONS.find((item) => item.key === section) || null;
}

export function permittedAdminSections(permissions = []) {
  const allowed = new Set(Array.isArray(permissions) ? permissions : []);
  return ADMIN_SECTIONS.filter((item) => allowed.has(item.permission));
}

export function canOpenAdminSection(section, permissions = []) {
  const definition = adminSectionDefinition(section);
  return Boolean(definition && new Set(permissions).has(definition.permission));
}

export function adminCanonicalPath(section = 'overview', id = null, params = {}) {
  const path = `/app/admin/${section}${id ? `/${id}` : ''}`;
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== null && value !== undefined && String(value).trim()) query.set(key, String(value));
  });
  return `${path}${query.size ? `?${query}` : ''}`;
}

export function adminDisputeTransitions(status) {
  return ({
    opened: ['awaiting_client', 'awaiting_freelancer', 'under_review', 'cancelled'],
    awaiting_client: ['awaiting_freelancer', 'under_review', 'cancelled'],
    awaiting_freelancer: ['awaiting_client', 'under_review', 'cancelled'],
    under_review: ['awaiting_client', 'awaiting_freelancer', 'resolved_client', 'resolved_freelancer', 'resolved_split', 'cancelled'],
    resolved_client: ['closed', 'under_review'],
    resolved_freelancer: ['closed', 'under_review'],
    resolved_split: ['closed', 'under_review'],
  })[status] || [];
}

export function adminLegacyHash(section = 'overview', id = null, params = {}) {
  const path = section === 'overview' ? '#admin' : `#admin/${section}${id ? `/${id}` : ''}`;
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== null && value !== undefined && String(value).trim()) query.set(key, String(value));
  });
  return `${path}${query.size ? `?${query}` : ''}`;
}

export function adminSectionNeedsRecentMfa(section) {
  return ADMIN_SENSITIVE_SECTIONS.has(section);
}

export function safeAdminControlError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  if (message.includes('recent administrator mfa')) return 'Verify a current authenticator code before continuing.';
  if (message.includes('permission') || message.includes('42501') || message.includes('row-level')) return 'Your administrator role does not permit that operation.';
  if (message.includes('final active super')) return 'The final active super administrator cannot be removed or demoted.';
  if (message.includes('read-only view')) return 'This is a read-only view of the account. Changes are switched off.';
  if (message.includes('different approver')) return 'A different authorized administrator must approve this high-value credit.';
  if (message.includes('duplicate')) return 'A duplicate operation was safely prevented.';
  if (message.includes('not found') || message.includes('p0002')) return 'The record is unavailable or outside your permitted scope.';
  if (message.includes('network') || message.includes('fetch')) return 'The secure request could not reach GoWorkora. Check the connection and retry.';
  return 'GoWorkora could not complete this administrator request.';
}

// Business-rule exceptions raised by the admin RPCs (check violations and
// invalid-parameter errors) are written for administrators, e.g. "All
// milestones must be approved or otherwise resolved before completion". Show
// those verbatim; anything else falls back to the generic safe message.
const ADMIN_RULE_ERROR_CODES = new Set(['22023', '23514', 'P0001']);

export function safeAdminActionError(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').replace(/\s+/g, ' ').trim();
  const technical = /duplicate key|violates|constraint|relation |column |syntax|function |permission|row-level|recent administrator mfa/i;
  if (ADMIN_RULE_ERROR_CODES.has(code) && message && message.length <= 200 && !/[<>]/.test(message) && !technical.test(message)) {
    return /[.!?]$/.test(message) ? message : `${message}.`;
  }
  return safeAdminControlError(error);
}

export function adminRoleLabel(value) {
  return String(value || 'administrator')
    .split('_')
    .map((part) => part ? `${part[0].toUpperCase()}${part.slice(1)}` : '')
    .join(' ');
}

export function compactAdminValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.join(', ') || '—';
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const date = new Date(text);
    if (!Number.isNaN(date.valueOf())) return date.toLocaleString();
  }
  return text;
}

// The record's own id comes first: a support request also carries the
// member's user_id, and its actions must target the request, not the member.
export function rowIdentity(row = {}) {
  return row.id || row.user_id || row.flag_key || row.key || '';
}

export function resourceActionOptions(section, row = {}) {
  if (section === 'companies') return row.verification_status === 'verified'
    ? [['reset_verification', 'Reset verification']] : [['verify', 'Verify'], ['reject', 'Reject']];
  if (section === 'jobs') return [
    [row.moderation_status === 'hidden' ? 'restore' : 'hide', row.moderation_status === 'hidden' ? 'Restore' : 'Hide'],
    ...(row.status === 'published' ? [['pause', 'Pause']] : []),
    ...(['published', 'paused'].includes(row.status) ? [['close', 'Close']] : []),
  ];
  if (section === 'contracts') return row.status === 'active' ? [['pause', 'Pause']] : row.status === 'paused' ? [['resume', 'Resume']] : [];
  if (section === 'work-diaries') return row.status === 'void' ? [] : [['void', 'Void entry']];
  if (section === 'messages') return row.status === 'open'
    ? [['reviewing', 'Start review'], ['dismissed', 'Dismiss']]
    : row.status === 'reviewing' ? [['resolved', 'Resolve'], ['dismissed', 'Dismiss']] : [];
  if (section === 'support') return [
    ...(row.assigned_admin_user_id ? [] : [['assign', 'Assign to me']]),
    ...(!['resolved', 'closed'].includes(row.status) ? [['in_progress', 'In progress'], ['waiting_for_user', 'Wait for user'], ['resolved', 'Resolve']] : []),
    ...(row.status === 'resolved' ? [['closed', 'Close']] : []),
  ];
  if (section === 'content') return [[row.is_active ? 'deactivate' : 'activate', row.is_active ? 'Deactivate' : 'Activate']];
  return [];
}

// ---------------------------------------------------------------------------
// Operations console helpers (Today queues, waiting times, activity labels).
// ---------------------------------------------------------------------------

// Profiles should get a decision within this many working days.
export const REVIEW_SLA_WORKING_DAYS = 2;

// Working days (Monday to Friday, UTC) after `from` up to and including `to`.
// Mirrors public.admin_working_days_between: submitted Monday, it has waited
// two working days on Wednesday.
export function workingDaysBetween(from, to = new Date()) {
  const start = new Date(from);
  const end = new Date(to);
  if (!from || Number.isNaN(start.valueOf()) || Number.isNaN(end.valueOf()) || end <= start) return 0;
  const first = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const last = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  let count = 0;
  for (let cursor = first + 86400000; cursor <= last; cursor += 86400000) {
    const weekday = new Date(cursor).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

// "overdue" once a profile has waited longer than the SLA, "due_today" on the
// last working day of it, otherwise "on_time".
export function reviewSlaState(submittedAt, now = new Date()) {
  if (!submittedAt) return 'on_time';
  const days = workingDaysBetween(submittedAt, now);
  if (days > REVIEW_SLA_WORKING_DAYS) return 'overdue';
  if (days === REVIEW_SLA_WORKING_DAYS) return 'due_today';
  return 'on_time';
}

// Short, human waiting time: "45 min", "5 h", "3 days".
export function waitingLabel(since, now = new Date()) {
  const start = new Date(since);
  if (!since || Number.isNaN(start.valueOf())) return '—';
  const minutes = Math.max(0, Math.floor((new Date(now) - start) / 60000));
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

// The Today queues in reading order. Each item links to the most specific
// view of that record.
export const TRIAGE_QUEUES = [
  { key: 'approvals', label: 'Profiles awaiting review', section: 'approvals', overdue: 'over 2 working days', empty: 'Every submitted profile has a decision.', link: (item) => adminCanonicalPath('approvals', item.id) },
  { key: 'support', label: 'Support requests', section: 'support', overdue: 'past response deadline', empty: 'No open support requests.', link: (item) => adminCanonicalPath('support', null, { q: item.id }) },
  { key: 'disputes', label: 'Open disputes', section: 'disputes', overdue: 'open 5+ days', empty: 'No disputes need a decision.', link: (item) => adminCanonicalPath('disputes', item.id) },
  { key: 'reports', label: 'Safety reports', section: 'reports', overdue: 'not triaged after a day', empty: 'No open safety reports.', link: (item) => adminCanonicalPath('reports', null, { q: item.id }) },
  { key: 'messages', label: 'Reported messages', section: 'messages', overdue: 'not reviewed after a day', empty: 'No reported messages.', link: (item) => adminCanonicalPath('messages', null, { q: item.id }) },
  { key: 'talent-requests', label: 'New talent requests', section: 'talent-requests', overdue: 'not contacted after a working day', empty: 'Every visitor request has been contacted.', link: (item) => adminCanonicalPath('talent-requests', null, { q: item.ref || item.title }) },
  { key: 'contracts', label: 'Stuck contracts', section: 'contracts', overdue: 'need a nudge', empty: 'Every contract is moving.', link: (item) => adminCanonicalPath('contracts', null, { q: item.id }) },
  { key: 'payments', label: 'Payment problems', section: 'payments', overdue: 'failed', empty: 'No failed or stalled payments.', link: (item) => adminCanonicalPath('payments', null, { q: item.id }) },
  { key: 'credits', label: 'Credits awaiting approval', section: 'credits', overdue: 'waiting over a day', empty: 'No credits waiting for a second approver.', link: () => adminCanonicalPath('credits') },
];

// Queues ordered for display: anything overdue first, then anything with
// items, then the quiet ones, keeping the reading order within a tier.
export function orderTriageQueues(queues = []) {
  const byKey = new Map((Array.isArray(queues) ? queues : []).map((queue) => [queue.key, queue]));
  const tier = (queue) => (Number(queue.overdue) > 0 ? 0 : Number(queue.count) > 0 ? 1 : 2);
  return TRIAGE_QUEUES
    .filter((definition) => byKey.has(definition.key))
    .map((definition, index) => ({ definition, queue: byKey.get(definition.key), index }))
    .sort((a, b) => tier(a.queue) - tier(b.queue) || a.index - b.index);
}

export const ACTIVITY_AREAS = {
  user: 'Accounts', profile: 'Approvals', note: 'Internal notes', restriction: 'Restrictions', credit: 'Credits',
  admin: 'Admin team & access', dispute: 'Disputes', job: 'Jobs', contract: 'Contracts', 'work-diary': 'Work diaries',
  'message-report': 'Reported messages', support: 'Support', company: 'Companies', content: 'Content',
  feature_flag: 'Feature flags', platform_setting: 'Platform settings', finance: 'Finance', founding: 'Founding beta',
  review: 'Reviews',
};

const ACTIVITY_PHRASES = {
  'user.suspended': 'suspended the account of',
  'user.active': 'reinstated the account of',
  'user.notice_sent': 'sent a notice to',
  'note.added': 'added an internal note about',
  'profile.review_approved': 'approved the profile of',
  'profile.review_changes_requested': 'asked for profile changes from',
  'profile.review_rejected': 'declined the profile of',
  'restriction.applied': 'restricted',
  'restriction.released': 'released a restriction on',
  'credit.requested': 'issued a credit to',
  'credit.approved': 'approved a credit for',
  'credit.reversed': 'reversed a credit for',
  'admin.view_as_started': 'opened a read-only view of',
  'admin.view_as_ended': 'closed the read-only view of',
  'admin.provisioned': 'provisioned administrator access for',
  'admin.membership_updated': 'changed the administrator access of',
  'admin.role_created': 'created an administrator role',
  'admin.role_updated': 'updated an administrator role',
  'admin.role_deleted': 'deleted an administrator role',
  'admin.role_permissions_updated': 'changed what a role can do',
  'dispute.status_changed': 'moved a dispute forward',
  'dispute.assigned': 'assigned a dispute',
  'job.hide': 'hid a job post',
  'job.restore': 'restored a job post',
  'job.pause': 'paused a job post',
  'job.close': 'closed a job post',
  'contract.pause': 'paused a contract',
  'contract.resume': 'resumed a contract',
  'feature_flag.created': 'created a feature flag',
  'feature_flag.updated': 'changed a feature flag',
  'platform_setting.updated': 'changed a platform setting',
  'finance.expense_created': 'recorded an expense',
  'finance.expense_updated': 'edited an expense',
  'finance.expense_deleted': 'deleted an expense',
  'founding.talent_request_status': 'updated a talent request',
};

// The verb phrase for an action type ("suspended the account of"), falling
// back to a readable version of the key for actions without a phrase.
export function activityPhrase(actionType = '') {
  const key = String(actionType || '');
  if (ACTIVITY_PHRASES[key]) return ACTIVITY_PHRASES[key];
  const [area, ...rest] = key.split('.');
  const verb = rest.join(' ').replace(/[_-]+/g, ' ').trim();
  const noun = (ACTIVITY_AREAS[area] || area.replace(/[_-]+/g, ' ')).toLowerCase();
  return verb ? `${verb} · ${noun}` : `recorded ${noun || 'an action'}`;
}

export function activityArea(actionType = '') {
  const area = String(actionType || '').split('.')[0];
  return ACTIVITY_AREAS[area] || area.replace(/[_-]+/g, ' ') || 'Other';
}

// Group activity rows by calendar day (local time), keeping the row order.
export function groupActivityByDay(rows = [], now = new Date()) {
  const dayKey = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? 'unknown' : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const today = dayKey(now);
  const yesterday = dayKey(new Date(new Date(now).valueOf() - 86400000));
  const groups = [];
  for (const row of rows) {
    const key = dayKey(row.created_at);
    let group = groups.find((entry) => entry.key === key);
    if (!group) {
      const label = key === today ? 'Today' : key === yesterday ? 'Yesterday'
        : key === 'unknown' ? 'Unknown date' : new Date(row.created_at).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      group = { key, label, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

// Field-level differences between sanitized before/after audit values.
export function activityChanges(before, after) {
  const left = before && typeof before === 'object' && !Array.isArray(before) ? before : {};
  const right = after && typeof after === 'object' && !Array.isArray(after) ? after : {};
  const ignored = new Set(['updated_at', 'created_at', 'id']);
  return [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .filter((key) => !ignored.has(key) && JSON.stringify(left[key]) !== JSON.stringify(right[key]))
    .slice(0, 12)
    .map((key) => ({ key, before: left[key] ?? null, after: right[key] ?? null }));
}

// Status choices for the resource filter bars (values match the database).
export const SECTION_STATUS_OPTIONS = {
  companies: ['unverified', 'pending', 'verified', 'rejected'],
  jobs: ['draft', 'published', 'paused', 'closed', 'filled', 'cancelled', 'hidden'],
  proposals: ['submitted', 'viewed', 'shortlisted', 'interview', 'accepted', 'rejected', 'withdrawn'],
  invitations: ['pending', 'viewed', 'accepted', 'declined', 'withdrawn', 'expired'],
  contracts: ['pending_funding', 'active', 'paused', 'disputed', 'completed', 'cancelled'],
  milestones: ['awaiting_funding', 'funded', 'in_progress', 'submitted', 'revision_requested', 'approved', 'released', 'refunded', 'cancelled', 'disputed'],
  messages: ['open', 'reviewing', 'resolved', 'dismissed'],
  disputes: ['opened', 'awaiting_client', 'awaiting_freelancer', 'under_review', 'resolved_client', 'resolved_freelancer', 'resolved_split', 'closed', 'cancelled'],
  reports: ['submitted', 'triaged', 'investigating', 'resolved', 'dismissed'],
  support: ['submitted', 'in_progress', 'waiting_for_user', 'resolved', 'closed'],
  payments: ['pending', 'processing', 'succeeded', 'failed', 'cancelled', 'reversed'],
};

// Client-side checks before a note or notice is sent (the database repeats them).
export function validateAdminNote(body) {
  const text = String(body || '').trim();
  if (text.length < 2) return 'Write a note before saving.';
  if (text.length > 4000) return 'Keep the note under 4,000 characters.';
  return '';
}

export function validateAdminNotice({ title, body, reason } = {}) {
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body || '').trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 120) return 'Write a title between 3 and 120 characters.';
  if (cleanBody.length < 10 || cleanBody.length > 2000) return 'Write a message between 10 and 2,000 characters.';
  if (String(reason || '').trim().length < 10) return 'Enter a reason of at least 10 characters.';
  return '';
}
