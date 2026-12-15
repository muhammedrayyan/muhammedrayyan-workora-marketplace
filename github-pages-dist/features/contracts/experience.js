import {
  BOARD_HEALTH_LABELS,
  TASK_STATUS_LABELS,
  canCompleteContract,
  canPlanTasks,
  contractActions,
  contractProgress,
  deliverableType,
  formatContractMoney,
  majorToMinor,
  milestoneActions,
  milestoneBudget,
  parseContractsRoute,
  safeContractError,
  statusLabel,
  taskActions,
  validateMilestoneDraft,
  validateSubmission,
  validateTaskDraft,
  workBoard,
} from './workflow.js?v=fl-pages-20261129';
import { clearPaymentIdempotencyKey, paymentFunctionError, paymentIdempotencyKey, safePaymentError } from '../payments/workflow.js?v=fl-pages-20261129';
import { safeLegacyAppHash, safeStripeNavigationUrl } from '../../shared/security.js?v=fl-pages-20261129';
import { featureBrandButton, featureBrandLink } from '../../shared/site-chrome.js?v=fl-pages-20261129';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { taskWording } from '../../shared/server-text.js?v=fl-pages-20261129';
import { contractNextStep } from './next-step.js?v=fl-pages-20261129';
import { AI_LOCK_CODES, BILLING_PATH, functionError, upgradeHintMarkup } from '../../shared/plans.js?v=fl-pages-20261129';
import { loadPaymentMode, paymentCopy } from '../../shared/payment-mode.js';
import { mountChangeRequests } from './change-requests.js?v=fl-pages-20261129';
import { canAgreeCriteria, criteriaSectionMarkup, criteriaText, deliveryCheckMarkup, fundingGate, loadVerifiedDelivery, parseCriteriaText, runDeliveryCheck, sameCriteria, suggestCriteria } from './verified-delivery.js?v=fl-pages-20261129';
import { agreementDocumentMarkup, bindAgreementPrint } from './agreements.js?v=fl-pages-20261129';
import { CAPTURE_MODES, ENTRY_FIELDS, bindTimesheetEntries, formatDuration, localDateValue, timesheetCsv, timesheetEntriesMarkup, timesheetError, timesheetFileName, timesheetTotals, validateTimesheetEntry } from '../../shared/timesheet.js?v=fl-pages-20261129';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

let root = null;
let activeContext = null;
let boardChannel = null;
let boardRefreshTimer = null;
let boardContractId = null;
// A drafted AI plan waiting for the client's decision, kept across live board refreshes.
let aiDraft = null;
let aiDrafting = false;
let payCopy = paymentCopy(true);
// The open tab on a contract page, kept while the page re-renders after an action.
const activeTabs = new Map();
let layoutListeners = null;
const CONTRACT_TABS = [['board', 'Work board'], ['milestones', 'Milestones'], ['activity', 'Activity'], ['agreement', 'Agreement'], ['details', 'Details']];
// Hourly contracts open on their timesheet; milestones show only when the contract has some.
const contractTabs = (contract, milestones) => contract.contract_type === 'hourly'
  ? [['timesheet', 'Timesheet'], ['board', 'Work board'], ...(milestones.length ? [['milestones', 'Milestones']] : []), ['activity', 'Activity'], ['agreement', 'Agreement'], ['details', 'Details']]
  : CONTRACT_TABS;
// Delivery checks and automatic payout plans for the open contract's milestones.
let deliveryData = { checks: [], plans: new Map(), days: 7 };
const runningChecks = new Set();
// Where the checklist in the milestone editor came from (manual, ai or rules).
let criteriaDraftSource = 'manual';
// The latest timesheet entries per contract, so the summary strip can redraw with the live board.
const timesheetCache = new Map();
const esc = (value) => { const node = document.createElement('span'); node.textContent = value ?? ''; return node.innerHTML; };
const MILESTONE_SUCCESS = {
  awaiting_funding: 'Milestone is ready to fund. Fund it so the freelancer can start work.',
  in_progress: 'Work started. The client can see this milestone is in progress.',
  approved: 'Work approved. Release the payment when you are ready.',
  revision_requested: 'Revision requested. The freelancer has been notified.',
  cancelled: 'Milestone cancelled.',
};
const date = (value) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)) : 'Not set';
const dateTime = (value) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Not recorded';
const dateInput = (value) => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const summary = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const money = (contract) => contract.contract_type === 'hourly' ? `${formatContractMoney(contract.hourly_rate_minor, contract.currency)}/hr` : formatContractMoney(contract.total_value_minor, contract.currency);

function show(html) {
  if (!root) {
    root = document.createElement('div');
    root.className = 'workora-contracts-root';
    document.body.classList.add('workora-contracts-active');
    document.body.append(root);
  }
  swapView(root, html);
}

function stopBoardLive() {
  clearTimeout(boardRefreshTimer);
  boardChannel?.unsubscribe();
  boardChannel = null;
  boardContractId = null;
}

export function unmountContractsExperience() {
  stopBoardLive();
  layoutListeners?.abort();
  layoutListeners = null;
  root?.remove();
  root = null;
  activeContext = null;
  document.body.classList.remove('workora-contracts-active');
}

function state(title, message, href = '#contracts', label = 'Your contracts') {
  return `<section class="contract-state"><h1>${esc(title)}</h1><p>${esc(message)}</p><a class="btn btn-dark" href="${href}">${esc(label)}</a></section>`;
}

function header(role, notifications) {
  const unread = notifications.filter((item) => !item.read_at).length;
  return `<header class="contract-header">${featureBrandButton('wc-home','brand contract-brand')}<nav aria-label="Contract workspace navigation">${role === 'client' ? '<a href="#dashboard/client">Dashboard</a><a href="#talent">Find talent</a><a href="#jobs/manage">My tasks</a>' : '<a href="#dashboard/freelancer">Dashboard</a><a href="#jobs">Find work</a><a href="#proposals">My proposals</a>'}<a class="active" href="#contracts">Contracts</a><a href="#messages">Messages</a><a href="#payments">${role === 'freelancer' ? 'Earnings' : 'Payments'}</a></nav><div class="contract-header-actions"><div class="notification-wrap"><button class="icon-button" id="wc-notifications" aria-label="${unread} unread notifications">♢${unread ? `<span>${unread}</span>` : ''}</button><div class="notification-panel" id="wc-notification-panel" hidden><div><strong>Notifications</strong><button id="wc-notification-close" aria-label="Close notifications">×</button></div>${notifications.length ? notifications.slice(0, 6).map((item) => `<a href="${esc(safeLegacyAppHash(item.action_url, '#notifications'))}"><span>${esc(item.title)}</span><small>${esc(item.body)}</small></a>`).join('') : '<p>You’re all caught up.</p>'}</div></div><button class="contract-signout" id="wc-signout">Sign out</button></div></header>`;
}

function shell(context, content) {
  const roleVariant = ['client', 'freelancer'].includes(context.role) ? ` contract-app--${context.role}` : '';
  show(`<main class="contract-app${roleVariant}">${header(context.role, context.notifications)}${content}</main>`);
  document.querySelector('#wc-home').onclick = context.onHome;
  document.querySelector('#wc-signout').onclick = context.onSignOut;
  const panel = document.querySelector('#wc-notification-panel');
  document.querySelector('#wc-notifications').onclick = async () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden && context.notifications.some((item) => !item.read_at)) {
      const now = new Date().toISOString();
      await context.supabase.from('notifications').update({ read_at: now }).eq('user_id', context.user.id).is('read_at', null);
      context.notifications = context.notifications.map((item) => ({ ...item, read_at: item.read_at || now }));
      document.querySelector('#wc-notifications span')?.remove();
    }
  };
  document.querySelector('#wc-notification-close').onclick = () => { panel.hidden = true; };
}

async function accountRole(supabase, user) {
  if (!user) return null;
  const { data } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  return ['client', 'freelancer'].includes(data?.role) ? data.role : null;
}

export async function mountContractsExperience({ supabase, user, routeHash, onHome, onSignOut }) {
  const role = await accountRole(supabase, user);
  if (!user) {
    show(`<main class="contract-app"><header class="contract-header">${featureBrandLink('brand contract-brand')}<nav aria-label="Contract support navigation"><a href="/how-it-works" data-route="/how-it-works">How it works</a><a href="/help" data-route="/help">Help Centre</a></nav></header>${state('Log in to view contracts', 'Contracts are private to their client, assigned freelancer, and authorized administrators.', '#account', 'Log in')}</main>`);
    return;
  }
  if (!role) {
    show(`<main class="contract-app"><header class="contract-header">${featureBrandLink('brand contract-brand')}<nav aria-label="Account support navigation"><a href="/app/onboarding" data-route="/app/onboarding">Complete profile</a><a href="/help" data-route="/help">Help Centre</a></nav></header>${state('Contract access unavailable', 'Complete a client or freelancer profile first.', '#account', 'Open account')}</main>`);
    return;
  }
  const [notificationResult, mode] = await Promise.all([
    supabase.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
    loadPaymentMode(supabase),
  ]);
  payCopy = mode;
  activeContext = { supabase, user, role, notifications: notificationResult.data || [], onHome, onSignOut };
  const route = parseContractsRoute(routeHash);
  if (route.view === 'detail') return renderWorkspace({ ...activeContext, contractId: route.contractId });
  return renderList(activeContext);
}

// Contract list tabs: where each contract stands, with counts.
export const CONTRACT_LIST_TABS = [
  ['active', 'Active', ['active']],
  ['attention', 'Needs attention', ['pending_funding', 'paused', 'disputed']],
  ['completed', 'Completed', ['completed']],
  ['closed', 'Closed', ['cancelled']],
];
export const contractListTab = (contract) => CONTRACT_LIST_TABS.find(([, , statuses]) => statuses.includes(contract.status))?.[0] || 'closed';
const ATTENTION_NOTE = {
  pending_funding: { client: 'Fund the first milestone so work can start.', freelancer: 'Waiting for the client to fund the first milestone.' },
  paused: { client: 'Paused. Resume when you’re ready.', freelancer: 'Paused by the client.' },
  disputed: { client: 'On hold while GoWorkora reviews a dispute.', freelancer: 'On hold while GoWorkora reviews a dispute.' },
};

async function renderList(context) {
  stopBoardLive();
  shell(context, state('Opening contracts', 'Checking your private contract workspaces…'));
  const { data: contracts, error } = await context.supabase.from('contracts').select('*').order('updated_at', { ascending: false });
  if (error) return shell(context, state('Contracts unavailable', safeContractError(error)));
  const rows = contracts || [];
  const ids = rows.map((item) => item.id);
  const hourlyIds = rows.filter((item) => item.contract_type === 'hourly').map((item) => item.id);
  const monday = (() => { const today = new Date(); today.setDate(today.getDate() - ((today.getDay() + 6) % 7)); return localDateValue(today); })();
  const [summaries, milestoneResult, timeResult] = await Promise.all([
    Promise.all(rows.map((contract) => context.supabase.rpc('contract_workspace_summary', { p_contract_id: contract.id }))),
    ids.length ? context.supabase.from('milestones').select('contract_id,title,status,amount_minor,due_at').in('contract_id', ids) : Promise.resolve({ data: [] }),
    hourlyIds.length ? context.supabase.from('work_diary_entries').select('contract_id,minutes,status').in('contract_id', hourlyIds).gte('work_date', monday) : Promise.resolve({ data: [] }),
  ]);
  const milestonesBy = new Map();
  (milestoneResult.data || []).forEach((item) => { if (!milestonesBy.has(item.contract_id)) milestonesBy.set(item.contract_id, []); milestonesBy.get(item.contract_id).push(item); });
  const weekMinutes = new Map();
  (timeResult.data || []).filter((entry) => entry.status !== 'void').forEach((entry) => weekMinutes.set(entry.contract_id, (weekMinutes.get(entry.contract_id) || 0) + (Number(entry.minutes) || 0)));
  const infoById = new Map(rows.map((contract, index) => [contract.id, summary(summaries[index]?.data)]));
  const counts = Object.fromEntries(CONTRACT_LIST_TABS.map(([key]) => [key, rows.filter((contract) => contractListTab(contract) === key).length]));
  let query = '', tab = counts.active ? 'active' : counts.attention ? 'attention' : counts.completed ? 'completed' : 'active';
  const card = (contract) => {
    const info = infoById.get(contract.id) || {};
    const counterpart = context.role === 'client' ? info.freelancer_name : (info.company_name || info.client_name);
    const hourly = contract.contract_type === 'hourly';
    const list = milestonesBy.get(contract.id) || [];
    const progress = contractProgress(list);
    const next = list.filter((item) => item.due_at && !['approved', 'released', 'cancelled', 'refunded'].includes(item.status)).sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
    const note = ATTENTION_NOTE[contract.status]?.[context.role] || '';
    const metric = hourly
      ? `<div class="cl-metric"><span>This week</span><strong>${esc(formatDuration(weekMinutes.get(contract.id) || 0))}</strong><small>${esc(formatContractMoney(Math.round(((weekMinutes.get(contract.id) || 0) / 60) * Number(contract.hourly_rate_minor || 0)), contract.currency))} at ${esc(money(contract))}</small></div>`
      : `<div class="cl-metric"><span>Milestones</span><strong>${progress.completedCount} of ${progress.totalCount} approved</strong><div class="cl-bar" role="progressbar" aria-label="Milestones approved" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}"><i style="width:${progress.percent}%"></i></div></div>`;
    const due = `<div class="cl-metric"><span>${hourly ? 'Started' : 'Next due'}</span><strong>${esc(hourly ? date(contract.started_at) : next ? date(next.due_at) : 'Nothing due')}</strong>${!hourly && next ? `<small>${esc(next.title)}</small>` : ''}</div>`;
    return `<article class="cl-card" data-status="${esc(contract.status)}"><header><div><div class="cl-chips"><span class="contract-status ${esc(contract.status)}">${esc(statusLabel(contract.status))}</span><span class="cl-type">${hourly ? 'Hourly' : 'Fixed price'}</span></div><h2><a href="#contracts/${esc(contract.id)}">${esc(contract.title)}</a></h2><p>With ${esc(counterpart || 'GoWorkora member')} · Updated ${esc(date(contract.updated_at))}</p></div><strong class="cl-value">${esc(money(contract))}</strong></header>${note ? `<p class="cl-note">${esc(note)}</p>` : ''}<div class="cl-metrics">${metric}${due}</div><footer class="proposal-review-actions"><a class="primary" href="#contracts/${esc(contract.id)}">Open contract</a>${hourly ? `<a href="#contracts/${esc(contract.id)}" data-open-tab="timesheet" data-contract-id="${esc(contract.id)}">Timesheet</a>` : ''}<button type="button" data-message-contract="${esc(contract.id)}">Message</button></footer></article>`;
  };
  const draw = () => {
    const visible = rows.filter((contract) => {
      const info = infoById.get(contract.id) || {};
      const counterpart = context.role === 'client' ? info.freelancer_name : (info.company_name || info.client_name);
      return contractListTab(contract) === tab && (!query || `${contract.title} ${counterpart || ''}`.toLowerCase().includes(query.toLowerCase()));
    });
    const label = CONTRACT_LIST_TABS.find(([key]) => key === tab)[1];
    const tabs = CONTRACT_LIST_TABS.map(([key, text]) => `<button type="button" role="tab" id="wc-ltab-${key}" aria-controls="wc-contract-panel" aria-selected="${tab === key}" tabindex="${tab === key ? 0 : -1}" data-list-tab="${key}">${esc(text)}${counts[key] ? `<span>${counts[key]}</span>` : ''}</button>`).join('');
    const empty = `<div class="contract-empty"><span>◇</span><h2>${query ? 'No contracts match' : rows.length ? `No ${label.toLowerCase()} contracts` : 'No contracts yet'}</h2><p>${query ? 'Try another search term.' : rows.length ? 'Other tabs have your other contracts.' : context.role === 'client' ? 'Hire from a proposal to start a contract.' : 'When a client hires you, the contract appears here.'}</p></div>`;
    shell(context, `<section class="contracts-shell cl"><div class="contracts-intro"><div><span>${context.role === 'client' ? 'Client workspace' : 'Freelancer workspace'}</span><h1>Your contracts</h1><p>${context.role === 'client' ? 'Fund milestones, follow the work and release payment, with every step recorded.' : 'Your hourly and fixed-price work, what’s due next and the time you’ve logged.'}</p></div><a class="btn btn-lime" href="${context.role === 'client' ? '#jobs/manage' : '#jobs'}">${context.role === 'client' ? 'Manage tasks' : 'Find work'}</a></div><div id="wc-alert"></div><nav class="cw-tabs" role="tablist" aria-label="Contract status">${tabs}</nav><div class="my-proposal-toolbar"><p>${rows.length} contract${rows.length === 1 ? '' : 's'} in total</p><label><span class="sr-only">Search contracts</span><input id="wc-contract-query" type="search" value="${esc(query)}" placeholder="Search by title or ${context.role === 'client' ? 'freelancer' : 'client'}"></label></div><div class="cl-list" id="wc-contract-panel" role="tabpanel" aria-labelledby="wc-ltab-${tab}">${visible.length ? visible.map(card).join('') : empty}</div></section>`);
    const tabButtons = [...document.querySelectorAll('[data-list-tab]')];
    const select = (key, focus = false) => { tab = key; draw(); if (focus) document.querySelector(`[data-list-tab="${key}"]`)?.focus(); };
    tabButtons.forEach((button, index) => { button.onclick = () => select(button.dataset.listTab); button.onkeydown = (event) => { const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]; if (!step) return; event.preventDefault(); select(tabButtons[(index + step + tabButtons.length) % tabButtons.length].dataset.listTab, true); }; });
    document.querySelector('#wc-contract-query').oninput = (event) => { query = event.target.value; draw(); const input = document.querySelector('#wc-contract-query'); input?.focus(); input?.setSelectionRange(query.length, query.length); };
    document.querySelectorAll('[data-open-tab]').forEach((link) => link.addEventListener('click', () => activeTabs.set(link.dataset.contractId, link.dataset.openTab)));
    document.querySelectorAll('[data-message-contract]').forEach((button) => button.onclick = async () => {
      button.disabled = true;
      const result = await context.supabase.rpc('start_contract_conversation', { p_contract_id: button.dataset.messageContract });
      if (result.error) { button.disabled = false; alert(safeContractError(result.error)); return; }
      if (result.data) location.hash = `messages/${result.data}`;
    });
  };
  draw();
}

function deliverableMarkup(items) {
  if (!items.length) return '';
  return `<details class="deliverable-versions"><summary>View ${items.length} submission version${items.length === 1 ? '' : 's'}</summary>${items.map((item) => `<article><div><strong>Version ${item.version_number}</strong><span>${esc(dateTime(item.created_at))}</span></div>${item.message ? `<p>${esc(item.message)}</p>` : ''}${item.url ? `<a href="${esc(item.url)}" target="_blank" rel="noreferrer">Open ${esc(item.file_name || 'deliverable')} ↗ <small>Signed link expires in 10 minutes</small></a>` : ''}</article>`).join('')}</details>`;
}

function milestoneMarkup(context, contract, milestone, index, deliverables, drafts) {
  const actions = milestoneActions(milestone, context.role, contract);
  const versions = deliverables.filter((item) => item.milestone_id === milestone.id);
  const nextStep = contract.status === 'disputed'
    ? ''
    : context.role === 'freelancer' && milestone.status === 'awaiting_funding'
    ? '<p class="milestone-next-step"><strong>Next step:</strong> Waiting for the client to fund this milestone. You can start work after funding is confirmed.</p>'
    : context.role === 'freelancer' && milestone.status === 'submitted'
      ? '<p class="milestone-next-step"><strong>Submitted for review.</strong> The client will approve the work or request a revision. See the delivery check below.</p>'
      : context.role === 'client' && milestone.status === 'awaiting_funding'
        ? '<p class="milestone-next-step"><strong>Next step:</strong> Fund this milestone so the freelancer can start work.</p>'
        : '';
  const note = actions.some((item) => ['request_revision', 'approve', 'cancel'].includes(item)) ? `<label class="action-note"><span>Action note</span><textarea data-note="${milestone.id}" rows="2"></textarea></label>` : '';
  const agreement = Array.isArray(milestone.acceptance_criteria) && milestone.acceptance_criteria.length;
  const submitHint = agreement ? `<p class="vd-submit-hint">After you submit, a delivery check compares your files, note and live link with the definition of done. Name your files clearly and say in the note how each item is covered. For a website, add the live link: GoWorkora opens it and tests it.${deliveryData.days ? ` If it passes and the client doesn’t review it within ${deliveryData.days} days, it pays out automatically.` : ''}</p>` : '';
  const gate = context.role === 'client' ? fundingGate(milestone) : { blocked: false };
  // Replacing a submission before review stays tucked away until it is wanted.
  const wrapSubmit = (html) => (html && milestone.status === 'submitted' ? `<details class="vd-resubmit"><summary>Fix something? Submit a new version before the client reviews it</summary>${html}</details>` : html);
  const submit = actions.includes('submit') ? `<div class="submission-box">${submitHint}<label><span>Submission message</span><textarea data-submit-message="${milestone.id}" rows="4"></textarea></label><label class="submission-link"><span>Live website link <small>(optional)</small></span><input data-submit-link="${milestone.id}" type="url" inputmode="url" autocomplete="url" placeholder="https://"><small>Both of you see the test results, with any problems to fix.</small></label><label class="deliverable-picker"><input data-submit-file="${milestone.id}" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.txt,.md,.csv,image/jpeg,image/png,image/webp"><strong>Choose deliverable file</strong><span>Optional · 25 MB maximum</span></label><button class="btn btn-dark" data-submit="${milestone.id}">${milestone.status === 'revision_requested' ? 'Submit revised version' : milestone.status === 'submitted' ? 'Submit a new version' : 'Submit for review'}</button></div>` : '';
  const buttons = [
    actions.includes('edit') ? `<button data-edit="${milestone.id}">Edit draft</button>` : '',
    actions.includes('edit') && drafts.length > 1 ? `<button data-reorder="${milestone.id}" data-direction="-1" ${drafts[0].id === milestone.id ? 'disabled' : ''}>Move up</button><button data-reorder="${milestone.id}" data-direction="1" ${drafts.at(-1).id === milestone.id ? 'disabled' : ''}>Move down</button>` : '',
    actions.includes('request_funding') ? `<button class="primary" data-milestone="${milestone.id}" data-state="awaiting_funding" ${gate.blocked ? `disabled aria-describedby="wc-gate-${milestone.id}"` : ''} ${gate.prompt ? `data-funding-prompt="${esc(gate.prompt)}"` : ''}>Request funding</button>` : '',
    actions.includes('fund_stripe_test') ? `<button class="test" data-stripe="fund" data-payment-milestone="${milestone.id}" ${gate.prompt ? `data-funding-prompt="${esc(gate.prompt)}"` : ''}>Fund milestone</button>` : '',
    actions.includes('start') ? `<button class="primary" data-milestone="${milestone.id}" data-state="in_progress">Start work</button>` : '',
    actions.includes('request_revision') ? `<button data-milestone="${milestone.id}" data-state="revision_requested">Request revision</button>` : '',
    actions.includes('approve') ? `<button class="primary" data-milestone="${milestone.id}" data-state="approved">Approve work</button>` : '',
    actions.includes('release_stripe_test') ? `<button class="primary" data-stripe="release" data-payment-milestone="${milestone.id}">Release payment</button>` : '',
    actions.includes('cancel') ? `<button class="danger" data-milestone="${milestone.id}" data-state="cancelled">Cancel milestone</button>` : '',
  ].join('');
  return `<article class="milestone-card" id="wc-ms-${esc(milestone.id)}"><div class="milestone-step-marker"><span>${String(index + 1).padStart(2, '0')}</span><i></i></div><div class="milestone-content"><header><div><span class="milestone-status ${esc(milestone.status)}">${esc(statusLabel(milestone.status))}</span>${milestone.funding_source === 'test' ? '<span class="test-chip">Test funding</span>' : ''}<h3>${esc(milestone.title)}</h3><p>${esc(milestone.description || 'No additional description.')}</p></div><strong>${esc(formatContractMoney(milestone.amount_minor, milestone.currency))}</strong></header>${criteriaSectionMarkup({ milestone, role: context.role, contract, esc })}${nextStep}<dl class="milestone-meta"><div><dt>Due</dt><dd>${esc(date(milestone.due_at))}</dd></div><div><dt>Versions</dt><dd>${versions.length}</dd></div><div><dt>Updated</dt><dd>${esc(date(milestone.updated_at))}</dd></div></dl>${deliverableMarkup(versions)}${deliveryCheckMarkup({ milestone, role: context.role, checks: deliveryData.checks, deliverables: versions, plan: deliveryData.plans.get(milestone.id) || null, esc, running: runningChecks.has(milestone.id) })}${note}${wrapSubmit(submit)}${actions.includes('request_funding') && gate.blocked ? `<p class="vd-gate" id="wc-gate-${milestone.id}">${esc(gate.reason)}</p>` : ''}<div class="milestone-actions">${buttons}</div></div></article>`;
}

async function renderWorkspace(context) {
  shell(context, state('Opening contract workspace', 'Retrieving milestones, signed deliverables, and activity…'));
  const { supabase, contractId } = context;
  const [contractResult, summaryResult, milestoneResult, eventResult, boardData, timesheetResult, agreementResult] = await Promise.all([
    supabase.from('contracts').select('*').eq('id', contractId).maybeSingle(),
    supabase.rpc('contract_workspace_summary', { p_contract_id: contractId }),
    supabase.from('milestones').select('*').eq('contract_id', contractId).order('sequence'),
    supabase.from('contract_events').select('*').eq('contract_id', contractId).order('created_at', { ascending: false }),
    loadBoardData(supabase, contractId),
    loadTimesheet(supabase, contractId),
    supabase.rpc('get_contract_agreement', { p_contract_id: contractId }),
  ]);
  if (contractResult.error || !contractResult.data) return shell(context, state('Contract unavailable', 'This contract is unavailable or you are not a participant.'));
  const contract = contractResult.data;
  const info = summary(summaryResult.data);
  const milestones = milestoneResult.data || [];
  const milestoneIds = milestones.map((item) => item.id);
  const [deliverableResult, delivery] = await Promise.all([
    milestoneIds.length ? supabase.from('deliverables').select('*').in('milestone_id', milestoneIds).order('version_number', { ascending: false }) : Promise.resolve({ data: [] }),
    loadVerifiedDelivery(supabase, milestoneIds).catch(() => ({ checks: [], plans: new Map(), days: 7 })),
  ]);
  deliveryData = delivery;
  const rows = deliverableResult.data || [];
  const deliverables = await Promise.all(rows.map(async (item) => {
    if (!item.file_path) return item;
    const signed = await supabase.storage.from('contract-deliverables').createSignedUrl(item.file_path, 600);
    return { ...item, url: signed.data?.signedUrl };
  }));
  const drafts = milestones.filter((item) => item.status === 'draft');
  const actions = contractActions(contract, context.role);
  const progress = contractProgress(milestones);
  const budget = milestoneBudget(contract, milestones);
  const total = budget.plannedMinor;
  const canComplete = canCompleteContract(contract, context.role, milestones);
  const milestoneCards = milestones.map((item, index) => milestoneMarkup(context, contract, item, index, deliverables, drafts)).join('');
  const board = boardMarkup(context, contract, info, milestones, boardData);
  const events = (eventResult.data || []).map((event, index) => `<li${index >= 8 ? ' class="cw-more-activity" hidden' : ''}><i></i><div><strong>${esc(statusLabel(event.event_type))}</strong><span>${esc(dateTime(event.created_at))}</span>${event.metadata?.reason ? `<p>${esc(event.metadata.reason)}</p>` : ''}</div>${event.to_status ? `<b>${esc(statusLabel(event.to_status))}</b>` : ''}</li>`).join('');
  const editor = context.role === 'client' && ['pending_funding', 'active', 'paused'].includes(contract.status) ? `<section class="milestone-editor" id="wc-editor" hidden><header><div><span>Delivery planning</span><h2 id="wc-editor-title">Create a draft milestone</h2></div></header><input type="hidden" id="wc-edit-id"><div class="milestone-form-grid"><label><span>Title</span><input id="wc-title"></label><label><span>Amount (${esc(contract.currency)})</span><input id="wc-amount" type="number" min="0" step="0.01"></label><label><span>Due date</span><input id="wc-due" type="datetime-local"></label><label class="wide"><span>Description</span><textarea id="wc-description" rows="4"></textarea></label><div class="wide vd-editor-criteria"><label for="wc-criteria"><span>Definition of done <small>One item per line · up to 10 · the freelancer agrees to it before funding</small></span></label><textarea id="wc-criteria" rows="5" placeholder="For example:\nSix poster designs delivered as print-ready PDFs\nEditable InDesign files included"></textarea><div class="vd-suggest"><button type="button" class="cw-button" id="wc-suggest-criteria">Suggest a checklist</button><small id="wc-criteria-source" aria-live="polite"></small></div></div></div><p class="milestone-budget" id="wc-budget" aria-live="polite"></p><div class="form-actions-row"><button type="button" class="cw-button" id="wc-cancel-edit">Cancel</button><button type="button" class="cw-button primary" id="wc-save-milestone">Create draft milestone</button></div></section>` : '';
  const completeAction = actions.includes('complete')
    ? `<button class="cw-button primary" data-contract-state="completed" ${canComplete ? '' : 'disabled aria-describedby="wc-completion-guidance" title="Resolve every milestone before completing this contract."'}>Complete contract</button>`
    : '';
  const closeGuidance = context.role === 'freelancer' && ['active', 'paused'].includes(contract.status)
    ? `<p class="contract-role-guidance">${contract.contract_type === 'hourly' ? 'The client ends this hourly contract when the work is done. You can leave a review once it is complete.' : 'The client closes this contract after all milestones are approved or otherwise resolved. You can leave a review once it is complete.'}</p>`
    : '';
  const contractButtons = `<button class="cw-button" data-contract-action="message">Message</button>${actions.includes('resume') ? '<button class="cw-button" data-contract-state="active">Resume contract</button>' : ''}${completeAction}`;
  const moreActions = [
    actions.includes('pause') ? '<button type="button" role="menuitem" data-contract-state="paused">Pause contract</button>' : '',
    info.job_slug ? `<a role="menuitem" href="#jobs/${esc(info.job_slug)}">View original task</a>` : '',
    `<a role="menuitem" href="#payments">Payment history</a>`,
    actions.includes('dispute') ? `<a role="menuitem" class="danger" href="#disputes?contract=${encodeURIComponent(contract.id)}">Open a dispute</a>` : '',
    actions.includes('cancel') ? '<button type="button" role="menuitem" class="danger" data-contract-state="cancelled">Cancel contract</button>' : '',
  ].join('');
  const tabs = contractTabs(contract, milestones);
  const savedTab = activeTabs.get(contract.id);
  const tab = tabs.some(([name]) => name === savedTab) ? savedTab : tabs[0][0];
  const timesheet = contract.contract_type === 'hourly' ? timesheetResult : null;
  if (timesheet) timesheetCache.set(contract.id, timesheet.entries);
  const stats = statsMarkup(contract, milestones);
  const nextStep = nextStepMarkup(contractNextStep({ contract, milestones, role: context.role, names: { client: info.company_name || info.client_name, freelancer: info.freelancer_name } }), tabs);
  const eventRows = eventResult.data || [];
  const tabCount = { milestones: milestones.length, activity: eventRows.length, timesheet: timesheet ? timesheet.entries.filter((entry) => entry.status !== 'void').length : 0 };
  const panel = (name, body) => `<div class="cw-panel" id="wc-panel-${name}" role="tabpanel" aria-labelledby="wc-tab-${name}" ${tab === name ? '' : 'hidden'}>${body}</div>`;
  const milestonesPanel = `<section class="contract-section"><header><div><span>Delivery plan</span><h2>Milestones</h2></div>${editor ? '<button type="button" class="cw-button primary" id="wc-new-milestone">New milestone</button>' : ''}</header><div class="milestone-progress"><div role="progressbar" aria-label="Delivery progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}"><span style="width:${progress.percent}%"></span></div><p><strong>${progress.completedCount} of ${progress.totalCount} milestones approved</strong><span>${progress.inProgressCount} in progress · ${esc(formatContractMoney(total, contract.currency))} planned${budget.valueMinor ? ` of ${esc(formatContractMoney(budget.valueMinor, contract.currency))}` : ''}</span></p></div>${context.role === 'client' && contract.status === 'pending_funding' ? `<p class="contract-flow-hint">Create a milestone, request its funding, then ${esc(payCopy.fundingHint)}. The freelancer can start after funding is confirmed.</p>` : ''}${editor}${milestoneCards ? `<div class="milestone-list">${milestoneCards}</div>` : '<div class="contract-empty compact"><h3>No milestones yet</h3><p>The client has not added milestones yet.</p></div>'}</section><div id="wc-change-requests"></div>`;
  const activityPanel = `<section class="contract-section activity"><header><div><span>Permanent record</span><h2>Contract activity</h2></div></header>${events ? `<ol>${events}</ol>${eventRows.length > 8 ? `<button type="button" class="cw-button" id="wc-show-activity">Show all ${eventRows.length} events</button>` : ''}` : '<p class="empty-copy">Contract activity will appear here.</p>'}</section>`;
  const deadlineEditor = actions.includes('deadline') ? `<div class="deadline-editor"><label><span>Change the deadline</span><input id="wc-deadline" type="datetime-local" value="${dateInput(contract.deadline_at)}" data-saved="${dateInput(contract.deadline_at)}"></label><div class="form-actions-row"><button type="button" class="cw-button" id="wc-reset-deadline" disabled>Reset</button><button type="button" class="cw-button primary" id="wc-save-deadline" disabled>Save deadline</button></div></div>` : '';
  // The written agreement both parties signed when the offer was accepted (features/contracts/agreements.js).
  const agreement = agreementResult?.error ? null : agreementResult?.data || null;
  const agreementPanel = agreement
    ? `<section class="contract-section agreement-panel">${agreementDocumentMarkup(agreement, { printable: true, heading: agreement.template_name, id: 'wc-agreement' })}</section>`
    : `<section class="contract-section agreement-panel"><header><div><span>Agreement</span><h2>No written agreement</h2></div></header><p class="empty-copy">${agreementResult?.error ? 'The agreement could not be loaded. Refresh to try again.' : 'This contract was accepted on GoWorkora’s Terms of Service only. The offer, milestones and done-means checklists recorded here are the agreed terms.'}</p></section>`;
  const detailsPanel = `<div class="cw-details"><section class="cw-card"><span>Participants</span><dl><div><dt>Client</dt><dd>${esc(info.company_name || info.client_name || 'GoWorkora client')}${info.company_name && info.client_name ? `<small>${esc(info.client_name)}</small>` : ''}</dd></div><div><dt>Freelancer</dt><dd>${esc(info.freelancer_name || 'GoWorkora freelancer')}</dd></div><div><dt>Task</dt><dd>${info.job_slug ? `<a href="#jobs/${esc(info.job_slug)}">${esc(info.job_title || contract.title)}</a>` : esc(info.job_title || contract.title)}</dd></div></dl></section><section class="cw-card"><span>Schedule</span><dl><div><dt>Started</dt><dd>${esc(date(contract.started_at))}</dd></div><div><dt>Deadline</dt><dd>${esc(date(contract.deadline_at))}</dd></div><div><dt>Completed</dt><dd>${esc(date(contract.completed_at))}</dd></div></dl>${deadlineEditor}</section><section class="cw-card payment-placeholder"><span>Payments</span><strong>${esc(payCopy.sidebarTitle)}</strong><p>${esc(payCopy.sidebarBody)}</p><a href="#payments">Open payment history →</a></section></div>`;
  shell(context, `<section class="contract-workspace cw"><div class="contract-breadcrumb"><a href="#contracts">← Your contracts</a></div><section class="cw-hero"><div class="cw-hero-main"><div class="contract-eyebrow"><span class="contract-status ${esc(contract.status)}">${esc(statusLabel(contract.status))}</span><span>${esc(statusLabel(contract.contract_type))} contract</span></div><h1>${esc(contract.title)}</h1><p>${esc(info.company_name || info.client_name || 'GoWorkora client')} <span aria-hidden="true">·</span> with ${esc(info.freelancer_name || 'GoWorkora freelancer')}</p></div><div class="cw-hero-actions">${contractButtons}${moreActions ? `<div class="cw-menu"><button type="button" class="cw-button" id="wc-more" aria-haspopup="menu" aria-expanded="false" aria-controls="wc-more-menu">More<span aria-hidden="true">▾</span></button><div class="cw-menu-list" id="wc-more-menu" role="menu" hidden>${moreActions}</div></div>` : ''}</div>${canComplete || !actions.includes('complete') ? '' : '<p class="cw-hero-hint" id="wc-completion-guidance">Resolve every milestone before completing this contract.</p>'}${closeGuidance}${contract.status === 'completed' ? `<a class="cw-button primary cw-review" href="#reviews?contract=${encodeURIComponent(contract.id)}">${context.role === 'client' ? 'Review freelancer' : 'Review client'}</a>` : ''}</section>${contract.status === 'disputed' ? `<div class="contract-hold-banner" role="status"><strong>On hold — dispute open</strong><span>Milestone funding, submissions, approvals and releases are paused until GoWorkora resolves the dispute. You can still message each other.</span><a href="#disputes?contract=${encodeURIComponent(contract.id)}">View dispute →</a></div>` : ''}${contract.funding_status === 'test_funded' ? '<div class="test-funding-banner"><strong>Test workflow only</strong><span>No real money has been funded, charged, held, paid, or released.</span></div>' : ''}<div id="wc-alert"></div>${nextStep}${stats}<nav class="cw-tabs" role="tablist" aria-label="Contract sections">${tabs.map(([name, label]) => `<button type="button" role="tab" id="wc-tab-${name}" aria-controls="wc-panel-${name}" aria-selected="${tab === name}" tabindex="${tab === name ? 0 : -1}" data-contract-tab="${name}">${esc(label)}${tabCount[name] ? `<span>${tabCount[name]}</span>` : ''}</button>`).join('')}</nav>${timesheet ? panel('timesheet', timesheetPanelMarkup({ ...context, info }, contract, timesheet)) : ''}${panel('board', board)}${tabs.some(([name]) => name === 'milestones') ? panel('milestones', milestonesPanel) : ''}${panel('activity', activityPanel)}${panel('agreement', agreementPanel)}${panel('details', detailsPanel)}</section>`);
  bindAgreementPrint(document.querySelector('#wc-panel-agreement'));
  bindWorkspace({ ...context, contract, milestones, drafts });
  void mountChangeRequests({ supabase, user: context.user, role: context.role, contract, container: document.querySelector('#wc-change-requests'), onChanged: () => renderWorkspace(context), onMessage: alert });
  if (timesheet) bindTimesheet({ ...context, contract, timesheet });
  bindBoard({ ...context, contract, info });
  startBoardLive({ ...context, contract, info });
  updateMilestoneBudget({ contract, milestones });
}

// "Your next step" card under the contract header (features/contracts/next-step.js).
const NEXT_STEP_LABELS = { action: 'Your next step', waiting: 'What happens next', done: 'Ready to finish' };
function nextStepMarkup(next, tabs) {
  if (!next) return '';
  const canOpen = next.tab && tabs.some(([name]) => name === next.tab);
  const button = canOpen && next.actionLabel ? `<button type="button" class="cw-button${next.tone === 'action' ? ' primary' : ''}" data-next-step-tab="${esc(next.tab)}"${next.milestoneId ? ` data-next-step-milestone="${esc(next.milestoneId)}"` : ''}>${esc(next.actionLabel)}</button>` : '';
  return `<section class="cw-next" data-tone="${esc(next.tone)}" aria-labelledby="wc-next-title"><div><span>${esc(NEXT_STEP_LABELS[next.tone] || NEXT_STEP_LABELS.waiting)}</span><h2 id="wc-next-title">${esc(next.title)}</h2><p>${esc(next.body)}</p></div>${button}</section>`;
}

// The summary strip under the contract header: money and dates from the same
// numbers the work board uses, refreshed with the board when the other side acts.
function statsMarkup(contract, milestones) {
  if (contract.contract_type === 'hourly') return hourlyStatsMarkup(contract, timesheetCache.get(contract.id) || []);
  const board = workBoard({ milestones });
  const progress = contractProgress(milestones);
  const stat = (label, value, note = '') => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong>${note ? `<small>${esc(note)}</small>` : ''}</div>`;
  return `<section class="cw-stats" aria-label="Contract summary">${stat('Contract value', money(contract), `${contract.currency} · fee ${contract.platform_fee_rate_basis_points / 100}%`)}${stat('Paid out', formatContractMoney(board.releasedMinor, contract.currency), `${formatContractMoney(board.escrowMinor, contract.currency)} in escrow`)}${stat('Not yet funded', formatContractMoney(board.unfundedMinor, contract.currency))}${stat('Milestones', `${progress.completedCount} of ${progress.totalCount} approved`, progress.inProgressCount ? `${progress.inProgressCount} in progress` : '')}${stat('Next due', board.nextDue ? date(board.nextDue.due_at) : 'No date set', board.nextDue ? board.nextDue.title : 'Add due dates to milestones')}</section>`;
}

function hourlyStatsMarkup(contract, entries) {
  const totals = timesheetTotals(entries);
  const amount = (minutes) => formatContractMoney(Math.round((minutes / 60) * Number(contract.hourly_rate_minor || 0)), contract.currency);
  const stat = (label, value, note = '') => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong>${note ? `<small>${esc(note)}</small>` : ''}</div>`;
  return `<section class="cw-stats" aria-label="Contract summary">${stat('Hourly rate', money(contract), `${contract.currency} · fee ${contract.platform_fee_rate_basis_points / 100}%`)}${stat('This week', formatDuration(totals.thisWeekMinutes), amount(totals.thisWeekMinutes))}${stat('Last week', formatDuration(totals.lastWeekMinutes), amount(totals.lastWeekMinutes))}${stat('Total time', formatDuration(totals.totalMinutes), amount(totals.totalMinutes))}${stat('Started', date(contract.started_at), contract.deadline_at ? `Ends ${date(contract.deadline_at)}` : 'No end date')}</section>`;
}

// ---- Timesheet (hourly contracts) -----------------------------------------------

async function loadTimesheet(supabase, contractId) {
  const [entryResult, rulesResult] = await Promise.all([
    supabase.from('work_diary_entries').select(ENTRY_FIELDS).eq('contract_id', contractId).order('work_date', { ascending: false }).order('created_at', { ascending: false }).limit(500),
    supabase.rpc('contract_timesheet_rules', { p_contract_id: contractId }),
  ]);
  return {
    entries: entryResult.data || [],
    rules: rulesResult.data || { edits_locked: false, capture_mode: 'active_screen', webcam_consent: false, effective_capture_mode: 'active_screen' },
    error: entryResult.error || rulesResult.error,
  };
}

function timesheetPanelMarkup(context, contract, timesheet) {
  const { entries, rules } = timesheet;
  const isClient = context.role === 'client', isFreelancer = context.role === 'freelancer';
  const active = contract.status === 'active';
  const locked = Boolean(rules.edits_locked);
  const freelancer = context.info?.freelancer_name || 'The freelancer';
  const modeLabel = (value) => CAPTURE_MODES.find(([key]) => key === value)?.[1] || 'Active screen';
  const settings = isClient
    ? `<section class="cw-card ts-settings"><span>Timesheet rules</span><label class="ts-switch"><input type="checkbox" id="wc-ts-lock" ${locked ? 'checked' : ''} ${active ? '' : 'disabled'}><span><strong>Lock manual time</strong><small>${esc(freelancer)} can’t add, edit or delete hand-entered time while this is on. Tracked time still records.</small></span></label><label class="ts-select"><span><strong>Desktop tracker captures</strong><small>Applies while ${esc(freelancer)} tracks time with the GoWorkora desktop app.</small></span><select id="wc-ts-mode" ${active ? '' : 'disabled'}>${CAPTURE_MODES.map(([value, label]) => `<option value="${value}" ${rules.capture_mode === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label><p class="ts-mode-note" id="wc-ts-mode-note">${esc(CAPTURE_MODES.find(([value]) => value === rules.capture_mode)?.[2] || '')}${rules.capture_mode === 'all_displays_webcam' ? (rules.webcam_consent ? ' The freelancer has agreed to webcam photos.' : ' The freelancer hasn’t agreed to webcam photos yet, so only screenshots are taken.') : ''}</p></section>`
    : `<section class="cw-card ts-settings"><span>Timesheet rules</span><dl><div><dt>Manual time</dt><dd>${locked ? 'Locked by the client' : 'You can add and edit'}</dd></div><div><dt>Tracker captures</dt><dd>${esc(modeLabel(rules.effective_capture_mode))}</dd></div></dl>${rules.capture_mode === 'all_displays_webcam' || rules.webcam_consent ? `<label class="ts-switch"><input type="checkbox" id="wc-ts-webcam" ${rules.webcam_consent ? 'checked' : ''}><span><strong>Allow webcam photos</strong><small>${rules.capture_mode === 'all_displays_webcam' ? 'The client asked for a webcam photo with each screenshot. It is only taken while you track time, you see when it happens, and you can turn this off at any time.' : 'You allowed webcam photos earlier. The client’s current setting takes no webcam photos; turn this off to withdraw your consent.'}</small></span></label>` : ''}</section>`;
  const addForm = isFreelancer && active && !locked ? `<form class="cw-card ts-add" id="wc-ts-add" data-no-discard novalidate><span>Add time</span><div class="ts-add-grid"><label><span>Date</span><input type="date" name="workDate" max="${localDateValue()}" value="${localDateValue()}" required></label><label><span>Hours</span><input type="number" name="hours" min="0.25" max="24" step="0.25" inputmode="decimal" placeholder="e.g. 2.5" required></label><label class="wide"><span>What you worked on</span><textarea name="memo" rows="2" maxlength="2000" placeholder="Describe the work so the client can follow along." required></textarea></label></div><div class="form-actions-row"><button type="reset" class="cw-button">Clear</button><button type="submit" class="cw-button primary">Add time</button></div></form>` : '';
  const lockedNote = isFreelancer && locked ? '<p class="ts-locked" role="status">The client has locked manual time on this contract. Ask them in Messages if an entry needs changing.</p>' : '';
  const canEdit = (entry) => isFreelancer && active && !locked && entry.status === 'recorded';
  const list = timesheetEntriesMarkup(entries, { canEdit, rateMinor: contract.hourly_rate_minor, currency: contract.currency });
  return `<div class="ts">${settings}${lockedNote}${addForm}<section class="cw-card ts-list"><div class="ts-list-head"><span>Timesheet</span><button type="button" class="cw-button" id="wc-ts-csv" ${entries.length ? '' : 'disabled'}>Download CSV</button></div>${timesheet.error ? '<p class="board-empty">The timesheet could not be loaded. Refresh to try again.</p>' : list || `<p class="board-empty">${isFreelancer ? 'No time recorded yet. Add time above, or track it with the GoWorkora desktop app when it’s available.' : 'No time recorded yet.'}</p>`}</section><p class="ts-app-note">Automatic tracking with screenshots is coming in the GoWorkora desktop app for Windows and Mac.</p></div>`;
}

function bindTimesheet(context) {
  const { supabase, contract, timesheet } = context;
  const refresh = async (message) => { activeTabs.set(contract.id, 'timesheet'); await renderWorkspace(context); alert(message, true); };
  const fail = (message) => alert(message);
  const lock = document.querySelector('#wc-ts-lock');
  lock?.addEventListener('change', async () => {
    const next = lock.checked;
    if (next && !await confirmDialog({ title: 'Lock manual time?', message: 'The freelancer won’t be able to add, edit or delete hand-entered time on this contract until you unlock it. They are notified.', confirmLabel: 'Lock manual time', cancelLabel: 'Keep unlocked' })) { lock.checked = false; return; }
    lock.disabled = true;
    const { error } = await supabase.rpc('set_contract_timesheet_settings', { p_contract_id: contract.id, p_edits_locked: next, p_capture_mode: null });
    if (error) { lock.checked = !next; lock.disabled = false; return fail(timesheetError(error)); }
    await refresh(next ? 'Manual time is locked. The freelancer has been told.' : 'Manual time is unlocked.');
  });
  const mode = document.querySelector('#wc-ts-mode');
  mode?.addEventListener('change', async () => {
    const previous = timesheet.rules.capture_mode;
    mode.disabled = true;
    const { error } = await supabase.rpc('set_contract_timesheet_settings', { p_contract_id: contract.id, p_edits_locked: null, p_capture_mode: mode.value });
    if (error) { mode.value = previous; mode.disabled = false; return fail(timesheetError(error)); }
    await refresh('Tracker capture setting saved.');
  });
  const webcam = document.querySelector('#wc-ts-webcam');
  webcam?.addEventListener('change', async () => {
    const next = webcam.checked;
    if (next && !await confirmDialog({ title: 'Allow webcam photos?', message: 'While you track time on this contract, the desktop app takes a webcam photo with each screenshot. The client can see them. You can turn this off at any time.', confirmLabel: 'Allow webcam photos', cancelLabel: 'Not now' })) { webcam.checked = false; return; }
    webcam.disabled = true;
    const { error } = await supabase.rpc('set_timesheet_webcam_consent', { p_contract_id: contract.id, p_consent: next });
    if (error) { webcam.checked = !next; webcam.disabled = false; return fail(timesheetError(error)); }
    await refresh(next ? 'Webcam photos allowed for this contract.' : 'Webcam photos turned off for this contract.');
  });
  const add = document.querySelector('#wc-ts-add');
  add?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(add);
    const values = { workDate: String(data.get('workDate') || ''), hours: String(data.get('hours') || ''), memo: String(data.get('memo') || '') };
    const errors = validateTimesheetEntry(values);
    if (Object.keys(errors).length) return fail(Object.values(errors)[0]);
    const button = add.querySelector('button[type=submit]');
    button.disabled = true;
    const { error } = await supabase.from('work_diary_entries').insert({ contract_id: contract.id, freelancer_user_id: context.user.id, work_date: values.workDate, minutes: Math.round(Number(values.hours) * 60), memo: values.memo.trim() });
    if (error) { button.disabled = false; return fail(timesheetError(error)); }
    await refresh(`${formatDuration(Math.round(Number(values.hours) * 60))} added to the timesheet.`);
  });
  const panel = document.querySelector('#wc-panel-timesheet');
  if (panel) bindTimesheetEntries(panel, { supabase, entries: timesheet.entries, onChanged: refresh, showError: fail });
  document.querySelector('#wc-ts-csv')?.addEventListener('click', () => {
    const blob = new Blob([timesheetCsv(timesheet.entries, new Map([[contract.id, contract.title]]))], { type: 'text/csv;charset=utf-8' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: timesheetFileName(contract.title) });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
}

// ---- Work board ---------------------------------------------------------------

async function loadBoardData(supabase, contractId) {
  const [taskResult, diaryResult] = await Promise.all([
    supabase.from('contract_tasks').select('*').eq('contract_id', contractId).order('sequence'),
    supabase.from('work_diary_entries').select('minutes').eq('contract_id', contractId),
  ]);
  return {
    tasks: taskResult.data || [],
    loggedMinutes: (diaryResult.data || []).reduce((sum, entry) => sum + (Number(entry.minutes) || 0), 0),
    error: taskResult.error,
  };
}

const hoursText = (value) => `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })} h`;

function taskMarkup(context, contract, milestone, task) {
  const actions = taskActions(task, context.role, contract, milestone, context.user?.id);
  const labels = { start: 'Start', done: 'Mark done', todo: 'Back to to-do', reopen: 'Reopen', remove: 'Remove' };
  const next = { start: 'in_progress', done: 'done', todo: 'todo', reopen: 'in_progress' };
  const buttons = actions.map((action) => action === 'remove'
    ? `<button class="text-button" data-task-remove="${esc(task.id)}">${labels[action]}</button>`
    : `<button class="${action === 'done' ? 'primary' : ''}" data-task-status="${esc(next[action])}" data-task-id="${esc(task.id)}">${labels[action]}</button>`).join('');
  const meta = [task.estimate_hours ? hoursText(task.estimate_hours) : '', task.status === 'done' && task.completed_at ? `Done ${date(task.completed_at)}` : ''].filter(Boolean).join(' · ');
  return `<li class="board-task" data-status="${esc(task.status)}"><span class="board-task-state">${esc(TASK_STATUS_LABELS[task.status] || task.status)}</span><div class="board-task-body"><strong>${esc(task.title)}</strong>${task.details ? `<p>${esc(task.details)}</p>` : ''}${meta ? `<small>${esc(meta)}</small>` : ''}</div>${buttons ? `<div class="board-task-actions">${buttons}</div>` : ''}</li>`;
}

function remainingToPlan(contract, milestones) {
  if (contract.contract_type !== 'fixed' || !(Number(contract.total_value_minor) > 0)) return 0;
  const planned = milestones.filter((item) => !['cancelled', 'refunded'].includes(item.status))
    .reduce((sum, item) => sum + (Number(item.amount_minor) || 0), 0);
  return Math.max(Number(contract.total_value_minor) - planned, 0);
}

function aiPlanMarkup(context, contract, milestones) {
  if (context.role !== 'client' || !['pending_funding', 'active', 'paused'].includes(contract.status)) return '';
  const draft = aiDraft?.contractId === contract.id ? aiDraft : null;
  if (draft) {
    const rows = draft.plan.milestones.map((item, index) => `<article><header><div><span>Milestone ${index + 1} · due ${esc(date(item.due_at))}</span><h4>${esc(item.title)}</h4></div><strong>${esc(formatContractMoney(item.amount_minor, draft.currency))}</strong></header><p>${esc(item.description)}</p>${item.done_means.length ? `<div class="milestone-criteria"><span>Done means</span><ul>${item.done_means.map((check) => `<li>${esc(check)}</li>`).join('')}</ul></div>` : ''}${item.tasks.length ? `<details><summary>${item.tasks.length} to-dos · ${esc(hoursText(item.tasks.reduce((sum, task) => sum + Number(task.estimate_hours || 0), 0)))}</summary><ol>${item.tasks.map((task) => `<li>${esc(task.title)} <small>${esc(hoursText(task.estimate_hours))}</small></li>`).join('')}</ol></details>` : ''}</article>`).join('');
    const questions = draft.plan.questions.length ? `<div class="ai-plan-questions"><strong>Worth deciding with the freelancer</strong><ul>${draft.plan.questions.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '';
    return `<section class="ai-plan" id="wc-ai-plan" aria-label="AI drafted plan"><header><span>${draft.source === 'brief' ? 'From your task post · not saved yet' : 'AI draft · not saved yet'}</span><h3>Your delivery plan</h3><p>${esc(draft.plan.summary)}</p></header>${upgradeHintMarkup(draft.upgrade, 'Drafting a plan with AI')}${questions}<div class="ai-plan-milestones">${rows}</div><footer><button class="primary" data-ai-apply>Use this plan</button><button class="secondary" data-ai-draft>Draft again</button><button class="text-button" data-ai-discard>Discard</button><small>Milestones are added as drafts. You can edit or remove them before requesting funding.</small></footer></section>`;
  }
  const remaining = remainingToPlan(contract, milestones);
  if (!remaining) return '';
  return `<section class="ai-plan ai-plan-offer" id="wc-ai-plan"><div><span>AI planning</span><h3>Turn the task post into a delivery plan</h3><p>Plan the remaining ${esc(formatContractMoney(remaining, contract.currency))} as milestones, each with a "done means" checklist you can check the work against, and the to-dos behind it. You review everything before it is saved.</p></div><button class="primary" data-ai-draft ${aiDrafting ? 'disabled' : ''}>${aiDrafting ? 'Drafting your plan… about 30–60 seconds' : 'Draft a plan with AI'}</button></section>`;
}

function boardMarkup(context, contract, info, milestones, data) {
  const board = workBoard({ milestones, tasks: data.tasks, loggedMinutes: data.loggedMinutes });
  const client = info.client_name || 'the client';
  const freelancer = info.freelancer_name || 'the freelancer';
  const hint = context.role === 'freelancer'
    ? `Break each milestone into to-dos and move them as you work. ${esc(client)} sees every change as it happens.`
    : `Updated live as ${esc(freelancer)} works. The freelancer moves to-dos along; you approve each milestone before payment is released.`;
  const hours = board.estimateHours
    ? `<strong>${hoursText(board.remainingHours)} left</strong><small>of ${hoursText(board.estimateHours)} estimated${board.loggedHours ? ` · ${hoursText(board.loggedHours)} logged` : ''}</small>`
    : `<strong>${board.loggedHours ? `${hoursText(board.loggedHours)} logged` : 'No estimates yet'}</strong><small>Add hours to to-dos to see time left</small>`;
  const summary = `<div class="board-summary">
    <article class="board-overall"><span>Overall progress</span><strong>${board.percent}%</strong><div class="board-bar" role="progressbar" aria-label="Overall progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${board.percent}"><span style="width:${board.percent}%"></span></div></article>
    <article><span>To-dos</span><strong>${board.tasksDone} of ${board.tasksTotal} done</strong><small>${board.tasksInProgress} in progress · ${board.tasksTotal - board.tasksDone} left</small></article>
    <article><span>Time</span>${hours}</article>
  </div>`;
  const columns = board.milestones.map((row) => {
    const { milestone, tasks, progress } = row;
    const form = canPlanTasks(contract, milestone)
      ? `<details class="board-add"><summary>Add a to-do</summary><form data-task-form="${esc(milestone.id)}" novalidate><label><span>To-do</span><input name="title" maxlength="160" required placeholder="e.g. Draft the homepage wireframe"></label><label><span>Estimated hours</span><input name="hours" type="number" min="0.25" max="1000" step="0.25" inputmode="decimal"></label><label class="wide"><span>Details (optional)</span><textarea name="details" rows="2" maxlength="2000"></textarea></label><button class="primary" type="submit">Add to-do</button></form></details>`
      : '';
    return `<article class="board-milestone" data-health="${esc(row.health)}"><header><div><h3>${esc(milestone.title)}</h3><span>${esc(statusLabel(milestone.status))} · ${progress.total ? `${progress.done}/${progress.total} to-dos` : 'No to-dos yet'}${milestone.due_at ? ` · due ${esc(date(milestone.due_at))}` : ''}</span></div><b class="board-health" data-health="${esc(row.health)}">${esc(BOARD_HEALTH_LABELS[row.health])}</b></header><div class="board-bar small" role="progressbar" aria-label="${esc(milestone.title)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${row.percent}"><span style="width:${row.percent}%"></span></div>${tasks.length ? `<ol class="board-tasks">${tasks.map((task) => taskMarkup(context, contract, milestone, task)).join('')}</ol>` : `<p class="board-empty">${context.role === 'freelancer' ? 'Add the steps you will take so the client can follow along.' : 'No to-dos yet. You or the freelancer can break this milestone into steps.'}</p>`}${form}</article>`;
  }).join('');
  return `<section class="contract-section work-board" id="wc-board"><header><div><span>Live progress</span><h2>Work board</h2></div><b class="board-health" data-health="${esc(board.health)}">${esc(BOARD_HEALTH_LABELS[board.health])}</b></header><p class="board-hint">${hint}</p>${aiPlanMarkup(context, contract, milestones)}${data.error ? '<p class="board-empty">The work board could not be loaded. Refresh to try again.</p>' : `${summary}${columns ? `<div class="board-milestones">${columns}</div>` : '<p class="board-empty">Add milestones to start planning the work.</p>'}`}</section>`;
}

function boardError(error) {
  const message = String(error?.message ?? error ?? '');
  if (/Only the freelancer|Only the person|Completed tasks stay|while the contract is active|milestone is closed|no longer accepts task/i.test(message)) return message.replace(/^.*?(Only|Completed|Task progress|This)/, '$1').replace(/\bTasks?\b/g, (word) => (word === 'Task' ? 'To-do' : 'To-dos')).replace(/\btasks\b/g, 'to-dos').replace(/\btask\b/g, 'to-do') + '.';
  return safeContractError(error, 'The to-do could not be saved. Please try again.');
}

function boardDirty() {
  return [...document.querySelectorAll('#wc-board [data-task-form] input, #wc-board [data-task-form] textarea')].some((field) => field.value.trim());
}

async function refreshBoard(context) {
  if (!document.querySelector('#wc-board') || boardContractId !== context.contractId) return;
  if (boardDirty()) return;
  const [milestoneResult, data] = await Promise.all([
    context.supabase.from('milestones').select('*').eq('contract_id', context.contractId).order('sequence'),
    loadBoardData(context.supabase, context.contractId),
  ]);
  const current = document.querySelector('#wc-board');
  if (!current || boardDirty()) return;
  const open = [...current.querySelectorAll('details.board-add[open] [data-task-form]')].map((form) => form.dataset.taskForm);
  // The live refresh that follows a person's own action must not wipe its confirmation.
  const notice = current.querySelector('.board-alert')?.outerHTML || '';
  current.outerHTML = boardMarkup(context, context.contract, context.info, milestoneResult.data || [], data);
  const strip = document.querySelector('.cw-stats');
  if (strip) strip.outerHTML = statsMarkup(context.contract, milestoneResult.data || []);
  open.forEach((id) => document.querySelector(`[data-task-form="${id}"]`)?.closest('details')?.setAttribute('open', ''));
  if (notice) document.querySelector('#wc-board .board-hint')?.insertAdjacentHTML('afterend', notice);
  bindBoard(context);
}

function startBoardLive(context) {
  stopBoardLive();
  boardContractId = context.contractId;
  boardChannel = context.supabase.channel(`goworkora-board-${context.contractId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_tasks', filter: `contract_id=eq.${context.contractId}` }, () => {
      clearTimeout(boardRefreshTimer);
      boardRefreshTimer = setTimeout(() => void refreshBoard(context), 250);
    })
    .subscribe();
}

function boardAlert(message, success = false) {
  const target = document.querySelector('#wc-board .board-hint');
  if (!target) return alert(message, success);
  document.querySelector('#wc-board .board-alert')?.remove();
  target.insertAdjacentHTML('afterend', `<div class="contract-alert board-alert ${success ? 'success' : 'error'}" role="${success ? 'status' : 'alert'}">${success ? '✓ ' : ''}${esc(message)}</div>`);
}

async function functionErrorMessage(error, fallback) {
  try {
    const body = await error?.context?.clone?.().json();
    if (body?.message) return taskWording(body.message);
  } catch {
    // Not a JSON reply.
  }
  return fallback;
}

function bindBoard(context) {
  const { supabase } = context;
  document.querySelectorAll('#wc-board [data-ai-draft]').forEach((button) => button.onclick = async () => {
    aiDrafting = true;
    aiDraft = null;
    await refreshBoard(context);
    const result = await supabase.functions.invoke('ai-contract-plan', { body: { contractId: context.contractId } });
    aiDrafting = false;
    if (result.error && AI_LOCK_CODES.includes((await functionError(result.error, '')).code)) {
      // AI plans are part of Pro: say so, with the way to upgrade; milestones can still be added by hand.
      await refreshBoard(context);
      boardAlert((await functionError(result.error, 'AI contract plans are part of GoWorkora Pro. You can add milestones by hand.')).message);
      const shown = document.querySelector('#wc-board .board-alert') || document.querySelector('#wc-alert .contract-alert');
      shown?.insertAdjacentHTML('beforeend', ` <span class="board-alert-link"><a href="${BILLING_PATH}" data-route="${BILLING_PATH}">See plans</a></span>`);
      return;
    }
    if (result.error || !result.data?.plan) {
      await refreshBoard(context);
      return boardAlert(await functionErrorMessage(result.error, 'The AI assistant could not draft a plan right now. Try again shortly.'));
    }
    aiDraft = { contractId: context.contractId, plan: result.data.plan, currency: result.data.currency, source: result.data.source || 'ai', upgrade: result.data.upgrade || null };
    await refreshBoard(context);
    document.querySelector('#wc-ai-plan')?.scrollIntoView({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  document.querySelector('#wc-board [data-ai-discard]')?.addEventListener('click', async () => {
    aiDraft = null;
    await refreshBoard(context);
  });
  document.querySelector('#wc-board [data-ai-apply]')?.addEventListener('click', async (event) => {
    const draft = aiDraft;
    if (!draft) return;
    event.currentTarget.disabled = true;
    const result = await supabase.rpc('apply_contract_plan', { p_contract_id: context.contractId, p_plan: { milestones: draft.plan.milestones } });
    if (result.error) { event.currentTarget.disabled = false; return boardAlert(safeContractError(result.error, 'The plan could not be saved. Please try again.')); }
    aiDraft = null;
    await renderWorkspace(context);
    alert(`Plan added: ${result.data} draft milestones with to-dos. Review them, then request funding for the first one.`, true);
  });
  document.querySelectorAll('#wc-board [data-task-form]').forEach((form) => form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const { errors, value } = validateTaskDraft({ title: fields.get('title'), hours: fields.get('hours') });
    if (errors.title || errors.hours) return boardAlert(errors.title || errors.hours);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    const result = await supabase.rpc('save_contract_task', { p_milestone_id: form.dataset.taskForm, p_title: value.title, p_details: String(fields.get('details') || ''), p_estimate_hours: value.hours });
    if (result.error) { button.disabled = false; return boardAlert(boardError(result.error)); }
    form.reset();
    await refreshBoard(context);
    boardAlert('To-do added to the plan.', true);
  });
  document.querySelectorAll('#wc-board [data-task-status]').forEach((button) => button.onclick = async () => {
    button.disabled = true;
    const result = await supabase.rpc('set_contract_task_status', { p_task_id: button.dataset.taskId, p_status: button.dataset.taskStatus });
    if (result.error) { button.disabled = false; return boardAlert(boardError(result.error)); }
    await refreshBoard(context);
    if (button.dataset.taskStatus === 'done') boardAlert('To-do marked done. The client has been notified.', true);
  });
  document.querySelectorAll('#wc-board [data-task-remove]').forEach((button) => button.onclick = async () => {
    if (!await confirmDialog({ title: 'Remove this to-do?', message: 'It disappears from the plan for both of you.', confirmLabel: 'Remove to-do', cancelLabel: 'Keep to-do', tone: 'danger' })) return;
    button.disabled = true;
    const result = await supabase.rpc('delete_contract_task', { p_task_id: button.dataset.taskRemove });
    if (result.error) { button.disabled = false; return boardAlert(boardError(result.error)); }
    await refreshBoard(context);
  });
}

// Running total in the milestone editor: planned amount against the contract
// value, updated as the client types; saving is blocked when it would go over.
function updateMilestoneBudget({ contract, milestones }) {
  const target = document.querySelector('#wc-budget');
  const save = document.querySelector('#wc-save-milestone');
  if (!target || !save) return;
  const editingId = document.querySelector('#wc-edit-id')?.value || null;
  const amountMinor = majorToMinor(document.querySelector('#wc-amount')?.value) || 0;
  const budget = milestoneBudget(contract, milestones, { editingId, amountMinor });
  const money = (value) => formatContractMoney(value, contract.currency);
  if (!budget.valueMinor) {
    target.textContent = `Milestones planned: ${money(budget.plannedMinor)}.`;
    target.className = 'milestone-budget';
  } else if (budget.over) {
    target.textContent = `Milestones would total ${money(budget.plannedMinor)}, more than the ${money(budget.valueMinor)} contract value. Lower this amount or cancel another draft milestone.`;
    target.className = 'milestone-budget over';
  } else if (budget.remainingMinor < 0) {
    target.textContent = `Milestones already total ${money(budget.plannedMinor)}, ${money(-budget.remainingMinor)} more than the ${money(budget.valueMinor)} contract value. Lower an amount or cancel a draft milestone.`;
    target.className = 'milestone-budget over';
  } else {
    target.textContent = `Milestones planned: ${money(budget.plannedMinor)} of ${money(budget.valueMinor)} contract value · ${money(Math.max(0, budget.remainingMinor))} left to plan.`;
    target.className = 'milestone-budget';
  }
  save.disabled = budget.over;
  if (budget.over) save.setAttribute('aria-describedby', 'wc-budget'); else save.removeAttribute('aria-describedby');
}

function alert(message, success = false) {
  const target = document.querySelector('#wc-alert');
  if (!target) return;
  target.innerHTML = `<div class="contract-alert ${success ? 'success' : 'error'}" role="${success ? 'status' : 'alert'}">${success ? '✓ ' : ''}${esc(message)}</div>`;
  // The alert sits at the top of the workspace; bring it into view when the action was further down.
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
}

async function run(context, button, action, success) {
  if (button) button.disabled = true;
  const result = await action();
  if (result.error) { alert(safeContractError(result.error)); if (button) button.disabled = false; return null; }
  // Re-render first: the workspace render replaces the alert region, which used to wipe this confirmation.
  await renderWorkspace(context);
  alert(success, true);
  return result.data;
}

function bindContractLayout(context) {
  const { contract } = context;
  const tabs = [...document.querySelectorAll('[data-contract-tab]')];
  const selectTab = (name, focus = false) => {
    activeTabs.set(contract.id, name);
    tabs.forEach((button) => { const on = button.dataset.contractTab === name; button.setAttribute('aria-selected', String(on)); button.tabIndex = on ? 0 : -1; if (on && focus) button.focus(); });
    document.querySelectorAll('.cw-panel').forEach((panel) => { panel.hidden = panel.id !== `wc-panel-${name}`; });
  };
  tabs.forEach((button, index) => {
    button.onclick = () => selectTab(button.dataset.contractTab);
    button.onkeydown = (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      selectTab(tabs[(index + step + tabs.length) % tabs.length].dataset.contractTab, true);
    };
  });
  document.querySelector('[data-next-step-tab]')?.addEventListener('click', (event) => {
    const { nextStepTab, nextStepMilestone } = event.currentTarget.dataset;
    selectTab(nextStepTab);
    if (!nextStepMilestone && nextStepTab === 'milestones' && document.querySelector('#wc-new-milestone')) { document.querySelector('#wc-new-milestone').click(); return; }
    const target = nextStepMilestone ? document.getElementById(`wc-ms-${nextStepMilestone}`) : document.querySelector(`#wc-panel-${nextStepTab}`);
    if (!target) return;
    target.setAttribute('tabindex', '-1');
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  });
  const more = document.querySelector('#wc-more');
  const menu = document.querySelector('#wc-more-menu');
  const closeMenu = () => { if (!menu || menu.hidden) return; menu.hidden = true; more.setAttribute('aria-expanded', 'false'); };
  more?.addEventListener('click', (event) => { event.stopPropagation(); menu.hidden = !menu.hidden; more.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) menu.querySelector('a, button')?.focus(); });
  menu?.addEventListener('keydown', (event) => { if (event.key === 'Escape') { closeMenu(); more.focus(); } });
  // One outside-click listener per render; the previous render's is removed.
  layoutListeners?.abort();
  layoutListeners = new AbortController();
  document.addEventListener('click', (event) => { if (!event.target.closest?.('.cw-menu')) closeMenu(); }, { signal: layoutListeners.signal });
  menu?.querySelectorAll('a, button').forEach((item) => item.addEventListener('click', closeMenu));
  document.querySelector('#wc-show-activity')?.addEventListener('click', (event) => {
    document.querySelectorAll('.cw-more-activity').forEach((row) => { row.hidden = false; });
    event.currentTarget.remove();
  });
  const deadline = document.querySelector('#wc-deadline');
  if (deadline) {
    const reset = document.querySelector('#wc-reset-deadline');
    const save = document.querySelector('#wc-save-deadline');
    const sync = () => { const changed = deadline.value !== deadline.dataset.saved; reset.disabled = !changed; save.disabled = !changed; };
    deadline.addEventListener('input', sync);
    deadline.addEventListener('change', sync);
    reset.addEventListener('click', () => { deadline.value = deadline.dataset.saved; sync(); });
  }
}

function openMilestoneEditor(focus = true) {
  const editor = document.querySelector('#wc-editor');
  if (!editor) return;
  editor.hidden = false;
  const button = document.querySelector('#wc-new-milestone');
  if (button) button.hidden = true;
  if (focus) { editor.scrollIntoView({ behavior: 'smooth', block: 'start' }); document.querySelector('#wc-title')?.focus({ preventScroll: true }); }
}

function bindWorkspace(context) {
  const { supabase, contractId, milestones, drafts, user } = context;
  bindContractLayout(context);
  document.querySelector('#wc-new-milestone')?.addEventListener('click', () => openMilestoneEditor());
  document.querySelectorAll('[data-contract-state]').forEach((button) => button.onclick = async () => {
    const next = button.dataset.contractState;
    const confirmation = {
      completed: { title: 'Complete this contract?', message: 'The contract closes and both sides can leave a review. No further milestones can be added.', confirmLabel: 'Complete contract', cancelLabel: 'Not yet' },
      cancelled: { title: 'Cancel this contract?', message: 'The contract ends for both sides. This cannot be undone.', confirmLabel: 'Cancel contract', cancelLabel: 'Keep contract', tone: 'danger', reason: { label: 'Why are you cancelling? Both sides see this.', minLength: 5, placeholder: 'For example, the project was put on hold.' } },
      paused: { title: 'Pause this contract?', message: 'Work stops until you resume it. Funded milestones stay in escrow.', confirmLabel: 'Pause contract', cancelLabel: 'Keep working' },
    }[next];
    const answer = confirmation ? await confirmDialog(confirmation) : true;
    if (!answer) return;
    const reason = typeof answer === 'string' ? answer : '';
    await run(context, button, () => supabase.rpc('change_contract_state', { p_contract_id: contractId, p_new_status: next, p_reason: reason || null }), `Contract ${statusLabel(next).toLowerCase()}.`);
  });
  document.querySelector('[data-contract-action="message"]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const result = await supabase.rpc('start_contract_conversation', { p_contract_id: contractId });
    if (result.error) {
      alert(safeContractError(result.error));
      button.disabled = false;
      return;
    }
    if (result.data) location.hash = `messages/${result.data}`;
  });
  document.querySelector('#wc-save-deadline')?.addEventListener('click', (event) => { const value = document.querySelector('#wc-deadline').value; void run(context, event.currentTarget, () => supabase.rpc('update_contract_deadline', { p_contract_id: contractId, p_deadline_at: value ? new Date(value).toISOString() : null }), 'Contract deadline updated.'); });
  document.querySelectorAll('[data-milestone]').forEach((button) => button.onclick = async () => {
    const reason = document.querySelector(`[data-note="${button.dataset.milestone}"]`)?.value || '';
    if (['revision_requested', 'cancelled'].includes(button.dataset.state) && reason.trim().length < 5) return alert('Add a short action note first.');
    if (button.dataset.state === 'awaiting_funding' && button.dataset.fundingPrompt && !await confirmDialog({ title: 'Request funding anyway?', message: button.dataset.fundingPrompt, confirmLabel: 'Request funding', cancelLabel: 'Go back' })) return;
    await run(context, button, () => supabase.rpc('change_milestone_state', { p_milestone_id: button.dataset.milestone, p_new_status: button.dataset.state, p_reason: reason || null }), (MILESTONE_SUCCESS[button.dataset.state] || `Milestone ${statusLabel(button.dataset.state).toLowerCase()}.`));
  });
  document.querySelectorAll('[data-stripe]').forEach((button) => button.onclick = async () => {
    const action = button.dataset.stripe, milestoneId = button.dataset.paymentMilestone;
    if (action === 'fund' && button.dataset.fundingPrompt && !await confirmDialog({ title: 'Fund this milestone anyway?', message: button.dataset.fundingPrompt, confirmLabel: 'Continue to payment', cancelLabel: 'Go back' })) return;
    if (action === 'release' && !await confirmDialog({title:'Release this milestone payment?',message:'The approved amount, less the platform fee, is paid to the freelancer. Released payments cannot be reversed here.',confirmLabel:'Release payment',cancelLabel:'Not yet'})) return;
    button.disabled = true;
    const name = action === 'fund' ? 'stripe-fund-milestone' : 'stripe-release-milestone';
    const result = await supabase.functions.invoke(name, { body: { milestoneId, idempotencyKey: paymentIdempotencyKey(action, milestoneId) } });
    if (result.error) { alert(safePaymentError(await paymentFunctionError(result.error))); button.disabled = false; return; }
    const checkoutUrl = safeStripeNavigationUrl(result.data?.checkoutUrl);
    if (checkoutUrl) location.assign(checkoutUrl);
    else if (result.data?.checkoutUrl) alert('Stripe returned an unsafe checkout destination. Please try again.');
    else { clearPaymentIdempotencyKey(action, milestoneId); await renderWorkspace(context); alert(payCopy.releaseDone, true); }
  });
  document.querySelectorAll('[data-reorder]').forEach((button) => button.onclick = () => {
    const index = drafts.findIndex((item) => item.id === button.dataset.reorder);
    const target = index + Number(button.dataset.direction);
    if (index < 0 || target < 0 || target >= drafts.length) return;
    const ordered = [...drafts];
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    void run(context, button, () => supabase.rpc('reorder_draft_milestones', { p_contract_id: contractId, p_milestone_ids: ordered.map((item) => item.id) }), 'Draft milestones reordered.');
  });
  const clearEditor = () => { criteriaDraftSource = 'manual'; const sourceNote = document.querySelector('#wc-criteria-source'); if (sourceNote) sourceNote.textContent = ''; document.querySelector('#wc-editor .gw-upgrade-hint')?.remove(); ['#wc-edit-id', '#wc-title', '#wc-amount', '#wc-due', '#wc-description', '#wc-criteria'].forEach((selector) => { const element = document.querySelector(selector); if (element) element.value = ''; }); const title = document.querySelector('#wc-editor-title'); if (title) title.textContent = 'Create a draft milestone'; const save = document.querySelector('#wc-save-milestone'); if (save) save.textContent = 'Create draft milestone'; const editorPanel = document.querySelector('#wc-editor'); if (editorPanel) editorPanel.hidden = true; const newButton = document.querySelector('#wc-new-milestone'); if (newButton) newButton.hidden = false; updateMilestoneBudget(context); };
  document.querySelectorAll('[data-edit]').forEach((button) => button.onclick = () => { const milestone = milestones.find((item) => item.id === button.dataset.edit); if (!milestone) return; document.querySelector('#wc-edit-id').value = milestone.id; document.querySelector('#wc-title').value = milestone.title; document.querySelector('#wc-amount').value = String(milestone.amount_minor / 100); document.querySelector('#wc-due').value = dateInput(milestone.due_at); document.querySelector('#wc-description').value = milestone.description || ''; document.querySelector('#wc-criteria').value = criteriaText(milestone.acceptance_criteria); criteriaDraftSource = milestone.criteria_source === 'plan' ? 'manual' : milestone.criteria_source || 'manual'; document.querySelector('#wc-editor-title').textContent = 'Update draft milestone'; document.querySelector('#wc-save-milestone').textContent = 'Save draft changes'; updateMilestoneBudget(context); openMilestoneEditor(); });
  document.querySelector('#wc-amount')?.addEventListener('input', () => updateMilestoneBudget(context));
  document.querySelector('#wc-cancel-edit')?.addEventListener('click', clearEditor);
  document.querySelector('#wc-save-milestone')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const value = { title: document.querySelector('#wc-title').value, amount: document.querySelector('#wc-amount').value, dueAt: document.querySelector('#wc-due').value, description: document.querySelector('#wc-description').value };
    const errors = validateMilestoneDraft(value);
    if (Object.keys(errors).length) return alert(Object.values(errors)[0]);
    const id = document.querySelector('#wc-edit-id').value;
    const amount = majorToMinor(value.amount);
    const due = value.dueAt ? new Date(value.dueAt).toISOString() : null;
    const criteria = parseCriteriaText(document.querySelector('#wc-criteria')?.value);
    const previous = id ? milestones.find((item) => item.id === id)?.acceptance_criteria || [] : [];
    button.disabled = true;
    const saved = id
      ? await supabase.rpc('update_draft_milestone', { p_milestone_id: id, p_title: value.title, p_description: value.description, p_amount_minor: amount, p_due_at: due })
      : await supabase.rpc('create_contract_milestone', { p_contract_id: contractId, p_title: value.title, p_description: value.description, p_amount_minor: amount, p_due_at: due });
    if (saved.error) { button.disabled = false; return alert(safeContractError(saved.error)); }
    const milestoneId = id || saved.data?.id;
    let criteriaError = null;
    if (milestoneId && !sameCriteria(criteria, previous)) {
      const result = await supabase.rpc('set_milestone_criteria', { p_milestone_id: milestoneId, p_criteria: criteria, p_source: criteriaDraftSource });
      criteriaError = result.error;
    }
    criteriaDraftSource = 'manual';
    await renderWorkspace(context);
    if (criteriaError) alert(`The milestone was saved, but its definition of done was not: ${safeContractError(criteriaError)}`);
    else alert(`${id ? 'Draft milestone updated.' : 'Draft milestone created.'}${criteria.length && !sameCriteria(criteria, previous) ? ' The freelancer has been asked to agree to the definition of done.' : ''}`, true);
  });
  document.querySelector('#wc-criteria')?.addEventListener('input', () => { if (criteriaDraftSource !== 'manual') { criteriaDraftSource = 'manual'; const note = document.querySelector('#wc-criteria-source'); if (note) note.textContent = 'Edited by you.'; } });
  document.querySelector('#wc-suggest-criteria')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const title = document.querySelector('#wc-title').value.trim();
    const note = document.querySelector('#wc-criteria-source');
    if (title.length < 2) return alert('Give the milestone a title first, so the suggestion fits it.');
    const field = document.querySelector('#wc-criteria');
    if (field.value.trim() && !await confirmDialog({ title: 'Replace your checklist?', message: 'The suggestion replaces what you have written in the definition of done.', confirmLabel: 'Replace it', cancelLabel: 'Keep mine' })) return;
    button.disabled = true;
    button.textContent = 'Suggesting…';
    const result = await suggestCriteria(supabase, { contractId, title, description: document.querySelector('#wc-description').value });
    button.disabled = false;
    button.textContent = 'Suggest a checklist';
    if (result.error) return alert(result.error);
    field.value = criteriaText(result.data?.criteria || []);
    criteriaDraftSource = ['ai', 'plan'].includes(result.data?.source) ? result.data.source : 'rules';
    const upgrade = result.data?.upgrade || null;
    if (note) note.textContent = criteriaDraftSource === 'ai' ? 'Suggested by Ora. Edit it to fit.' : criteriaDraftSource === 'plan' ? 'The checks for this milestone from your task post. Edit them to fit.' : upgrade ? 'Suggested automatically from your milestone and task post. Edit it to fit.' : 'Suggested automatically from your milestone and task post (AI is not switched on). Edit it to fit.';
    // Without AI because of the plan: a small note under the button, never in the way.
    document.querySelector('#wc-editor .vd-editor-criteria .gw-upgrade-hint')?.remove();
    if (upgrade) document.querySelector('#wc-editor .vd-suggest')?.insertAdjacentHTML('afterend', upgradeHintMarkup(upgrade, 'Suggesting a checklist with AI'));
  });
  document.querySelectorAll('[data-submit-file]').forEach((input) => input.onchange = () => { const label = input.closest('label').querySelector('strong'); label.textContent = input.files?.[0]?.name || 'Choose deliverable file'; });
  document.querySelectorAll('[data-submit]').forEach((button) => button.onclick = async () => {
    const milestoneId = button.dataset.submit;
    const link = (document.querySelector(`[data-submit-link="${milestoneId}"]`)?.value || '').trim();
    if (link && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(link)) return alert('Enter the full live link, starting with https://');
    // The delivery check finds the site from this line in the note.
    const typed = document.querySelector(`[data-submit-message="${milestoneId}"]`)?.value || '';
    const message = link ? `Live site: ${link}${typed.trim() ? `\n\n${typed}` : ''}` : typed;
    const file = document.querySelector(`[data-submit-file="${milestoneId}"]`)?.files?.[0] || null;
    const errors = validateSubmission({ message, file });
    if (Object.keys(errors).length) return alert(Object.values(errors)[0]);
    button.disabled = true;
    let path = null;
    if (file) {
      const extension = file.name.split('.').pop()?.toLowerCase() || 'bin';
      path = `${contractId}/${milestoneId}/${user.id}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage.from('contract-deliverables').upload(path, file, { contentType: deliverableType(file), upsert: false });
      if (upload.error) { button.disabled = false; return alert(safeContractError(upload.error)); }
    }
    const result = await supabase.rpc('submit_milestone_work', { p_milestone_id: milestoneId, p_message: message, p_file_path: path, p_file_name: file?.name || null, p_content_type: file ? deliverableType(file) : null, p_size_bytes: file?.size || null });
    if (result.error) { if (path) await supabase.storage.from('contract-deliverables').remove([path]); button.disabled = false; return alert(safeContractError(result.error)); }
    // The delivery check runs straight away so the freelancer can fix things before the client looks.
    runningChecks.add(milestoneId);
    await renderWorkspace(context);
    alert('Work submitted for client review. Running the delivery check…', true);
    const check = await runDeliveryCheck(supabase, milestoneId);
    runningChecks.delete(milestoneId);
    await renderWorkspace(context);
    if (check.error) alert(`Work submitted. ${check.error}`);
    else alert(check.data?.check?.overall === 'passed' ? 'Work submitted. Ora’s check found every agreed point met.' : 'Work submitted. Ora’s check found points to look at.', check.data?.check?.overall === 'passed');
  });
  document.querySelectorAll('[data-agree-criteria]').forEach((button) => button.onclick = async () => {
    const milestone = milestones.find((item) => item.id === button.dataset.agreeCriteria);
    if (!milestone || !canAgreeCriteria(milestone, context.role, context.contract)) return;
    if (!await confirmDialog({ title: 'Agree to this definition of done?', message: `The delivery check and the client's review use this list:\n• ${milestone.acceptance_criteria.join('\n• ')}`, confirmLabel: 'I agree', cancelLabel: 'Not yet' })) return;
    await run(context, button, () => supabase.rpc('agree_milestone_criteria', { p_milestone_id: milestone.id }), 'You agreed to the definition of done. The client has been told.');
  });
  document.querySelectorAll('[data-run-check]').forEach((button) => button.onclick = async () => {
    const milestoneId = button.dataset.runCheck;
    runningChecks.add(milestoneId);
    button.disabled = true;
    button.textContent = 'Checking…';
    const check = await runDeliveryCheck(supabase, milestoneId);
    runningChecks.delete(milestoneId);
    await renderWorkspace(context);
    if (check.error) alert(check.error); else alert('Delivery check updated.', true);
    // The automatic check ran instead of Ora because of the client's plan.
    if (!check.error && check.data?.upgrade) document.querySelector('#wc-alert')?.insertAdjacentHTML('beforeend', upgradeHintMarkup(check.data.upgrade, 'The AI delivery check'));
  });
}
