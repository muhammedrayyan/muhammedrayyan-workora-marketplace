import {
  BOARD_HEALTH_LABELS,
  TASK_STATUS_LABELS,
  canCompleteContract,
  canPlanTasks,
  contractActions,
  contractProgress,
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
} from './workflow.js?v=board-20261127';
import { clearPaymentIdempotencyKey, paymentFunctionError, paymentIdempotencyKey, safePaymentError } from '../payments/workflow.js?v=payments-20261127';
import { safeLegacyAppHash, safeStripeNavigationUrl } from '../../shared/security.js';
import { featureBrandButton, featureBrandLink } from '../../shared/site-chrome.js?v=hide-pricing-20261127';
import { confirmDialog } from '../../shared/confirm-dialog.js';
import { loadPaymentMode, paymentCopy } from '../../shared/payment-mode.js';

let root = null;
let activeContext = null;
let boardChannel = null;
let boardRefreshTimer = null;
let boardContractId = null;
// A drafted AI plan waiting for the client's decision, kept across live board refreshes.
let aiDraft = null;
let aiDrafting = false;
let payCopy = paymentCopy(true);
const esc = (value) => { const node = document.createElement('span'); node.textContent = value ?? ''; return node.innerHTML; };
const MILESTONE_SUCCESS = {
  awaiting_funding: 'Milestone is ready to fund. Fund it so the freelancer can start work.',
  in_progress: 'Work started. The client can see this milestone is in progress.',
  approved: 'Work approved. Release the payment when you are ready.',
  revision_requested: 'Revision requested. The freelancer has been notified.',
  cancelled: 'Milestone cancelled.',
};
const FUNDING_LABELS = { not_funded: 'Not funded yet', partially_funded: 'Partly funded', verified_funded: 'Funded in escrow', test_funded: 'Funded (test payment)', refunded: 'Refunded' };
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
  root.innerHTML = html;
  root.scrollTop = 0;
}

function stopBoardLive() {
  clearTimeout(boardRefreshTimer);
  boardChannel?.unsubscribe();
  boardChannel = null;
  boardContractId = null;
}

export function unmountContractsExperience() {
  stopBoardLive();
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
  return `<header class="contract-header">${featureBrandButton('wc-home','brand contract-brand')}<nav aria-label="Contract workspace navigation">${role === 'client' ? '<a href="#dashboard/client">Dashboard</a><a href="#talent">Find talent</a><a href="#jobs/manage">My jobs</a>' : '<a href="#dashboard/freelancer">Dashboard</a><a href="#jobs">Find work</a><a href="#proposals">My proposals</a>'}<a class="active" href="#contracts">Contracts</a><a href="#messages">Messages</a><a href="#payments">${role === 'freelancer' ? 'Earnings' : 'Payments'}</a></nav><div class="contract-header-actions"><div class="notification-wrap"><button class="icon-button" id="wc-notifications" aria-label="${unread} unread notifications">♢${unread ? `<span>${unread}</span>` : ''}</button><div class="notification-panel" id="wc-notification-panel" hidden><div><strong>Notifications</strong><button id="wc-notification-close" aria-label="Close notifications">×</button></div>${notifications.length ? notifications.slice(0, 6).map((item) => `<a href="${esc(safeLegacyAppHash(item.action_url, '#notifications'))}"><span>${esc(item.title)}</span><small>${esc(item.body)}</small></a>`).join('') : '<p>You’re all caught up.</p>'}</div></div><button class="contract-signout" id="wc-signout">Sign out</button></div></header>`;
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

async function renderList(context) {
  stopBoardLive();
  shell(context, state('Opening contracts', 'Checking your private contract workspaces…'));
  const { data: contracts, error } = await context.supabase.from('contracts').select('*').order('updated_at', { ascending: false });
  if (error) return shell(context, state('Contracts unavailable', safeContractError(error)));
  const rows = contracts || [];
  const summaries = await Promise.all(rows.map((contract) => context.supabase.rpc('contract_workspace_summary', { p_contract_id: contract.id })));
  const ids = rows.map((item) => item.id);
  const milestones = ids.length ? (await context.supabase.from('milestones').select('contract_id').in('contract_id', ids)).data || [] : [];
  const counts = milestones.reduce((result, item) => ({ ...result, [item.contract_id]: (result[item.contract_id] || 0) + 1 }), {});
  const infoById = new Map(rows.map((contract, index) => [contract.id, summary(summaries[index]?.data)]));
  let query = '', filter = 'all';
  const card = (contract) => {
    const info = infoById.get(contract.id) || {};
    const counterpart = context.role === 'client' ? info.freelancer_name : info.client_name;
    return `<a class="contract-list-card" href="#contracts/${contract.id}"><div class="contract-list-main"><div><span class="contract-status ${esc(contract.status)}">${esc(statusLabel(contract.status))}</span><h2>${esc(contract.title)}</h2><p>With ${esc(counterpart || 'GoWorkora participant')} · Updated ${esc(date(contract.updated_at))}</p></div><strong>${esc(money(contract))}</strong></div><footer><span>${counts[contract.id] || 0} milestone${(counts[contract.id] || 0) === 1 ? "" : "s"}</span><span>${contract.deadline_at ? `Due ${esc(date(contract.deadline_at))}` : 'No end date'}</span><span>${esc(FUNDING_LABELS[contract.funding_status] || statusLabel(contract.funding_status))}</span><b>Open workspace →</b></footer></a>`;
  };
  const draw = () => {
    const visible = rows.filter((contract) => {
      const info = infoById.get(contract.id) || {};
      const counterpart = context.role === 'client' ? info.freelancer_name : info.client_name;
      return (filter === 'all' || contract.status === filter)
        && (!query || `${contract.title} ${counterpart || ''}`.toLowerCase().includes(query.toLowerCase()));
    });
    const active = rows.filter((contract) => contract.status === 'active').length;
    const action = rows.filter((contract) => ['pending_funding', 'paused', 'disputed'].includes(contract.status)).length;
    const completed = rows.filter((contract) => contract.status === 'completed').length;
    shell(context, `<section class="contracts-shell"><div class="contracts-intro"><div><span>${context.role === 'client' ? 'Client workspace' : 'Freelancer workspace'}</span><h1>Your contracts</h1><p>${context.role === 'client' ? 'Fund milestones, review delivered work and release payment, with every step recorded.' : 'Track milestones, submit your work and see when payment is released, with every step recorded.'}</p></div><a class="btn btn-lime" href="${context.role === 'client' ? '#jobs/manage' : '#jobs'}">${context.role === 'client' ? 'Manage jobs' : 'Find work'}</a></div><section class="workspace-summary-grid" aria-label="Contract summary"><article><span>Active</span><strong>${active}</strong><small>Work in progress</small></article><article><span>Needs attention</span><strong>${action}</strong><small>Funding, pause or dispute</small></article><article><span>Completed</span><strong>${completed}</strong><small>Finished contracts</small></article></section><div class="workspace-list-toolbar"><label><span class="sr-only">Search contracts</span><input id="wc-contract-query" type="search" value="${esc(query)}" placeholder="Search contracts or clients"></label><label><span>Status</span><select id="wc-contract-filter"><option value="all">All statuses</option>${['pending_funding','active','paused','completed','cancelled','disputed'].map((value) => `<option value="${value}" ${filter === value ? 'selected' : ''}>${esc(statusLabel(value))}</option>`).join('')}</select></label></div>${visible.length ? `<div class="contract-list">${visible.map(card).join('')}</div>` : `<div class="contract-empty"><span>◇</span><h2>${rows.length ? 'No contracts match' : 'No contracts yet'}</h2><p>${rows.length ? 'Try another status or search term.' : context.role === 'client' ? 'Accept an eligible proposal to create a contract atomically.' : 'Accepted proposals will appear here.'}</p></div>`}</section>`);
    document.querySelector('#wc-contract-filter').onchange = (event) => { filter = event.target.value; draw(); };
    document.querySelector('#wc-contract-query').oninput = (event) => { query = event.target.value; draw(); const input = document.querySelector('#wc-contract-query'); input?.focus(); input?.setSelectionRange(query.length, query.length); };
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
      ? '<p class="milestone-next-step"><strong>Submitted for review.</strong> The client will approve the work or request a revision.</p>'
      : context.role === 'client' && milestone.status === 'awaiting_funding'
        ? '<p class="milestone-next-step"><strong>Next step:</strong> Fund this milestone so the freelancer can start work.</p>'
        : '';
  const note = actions.some((item) => ['request_revision', 'approve', 'cancel'].includes(item)) ? `<label class="action-note"><span>Action note</span><textarea data-note="${milestone.id}" rows="2"></textarea></label>` : '';
  const submit = actions.includes('submit') ? `<div class="submission-box"><label><span>Submission message</span><textarea data-submit-message="${milestone.id}" rows="4"></textarea></label><label class="deliverable-picker"><input data-submit-file="${milestone.id}" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.txt,image/jpeg,image/png,image/webp"><strong>Choose deliverable file</strong><span>Optional · 25 MB maximum</span></label><button class="btn btn-dark" data-submit="${milestone.id}">${milestone.status === 'revision_requested' ? 'Submit revised version' : 'Submit for review'}</button></div>` : '';
  const buttons = [
    actions.includes('edit') ? `<button data-edit="${milestone.id}">Edit draft</button>` : '',
    actions.includes('edit') && drafts.length > 1 ? `<button data-reorder="${milestone.id}" data-direction="-1" ${drafts[0].id === milestone.id ? 'disabled' : ''}>Move up</button><button data-reorder="${milestone.id}" data-direction="1" ${drafts.at(-1).id === milestone.id ? 'disabled' : ''}>Move down</button>` : '',
    actions.includes('request_funding') ? `<button class="primary" data-milestone="${milestone.id}" data-state="awaiting_funding">Request funding</button>` : '',
    actions.includes('fund_stripe_test') ? `<button class="test" data-stripe="fund" data-payment-milestone="${milestone.id}">Fund milestone</button>` : '',
    actions.includes('start') ? `<button class="primary" data-milestone="${milestone.id}" data-state="in_progress">Start work</button>` : '',
    actions.includes('request_revision') ? `<button data-milestone="${milestone.id}" data-state="revision_requested">Request revision</button>` : '',
    actions.includes('approve') ? `<button class="primary" data-milestone="${milestone.id}" data-state="approved">Approve work</button>` : '',
    actions.includes('release_stripe_test') ? `<button class="primary" data-stripe="release" data-payment-milestone="${milestone.id}">Release payment</button>` : '',
    actions.includes('cancel') ? `<button class="danger" data-milestone="${milestone.id}" data-state="cancelled">Cancel milestone</button>` : '',
  ].join('');
  return `<article class="milestone-card"><div class="milestone-step-marker"><span>${String(index + 1).padStart(2, '0')}</span><i></i></div><div class="milestone-content"><header><div><span class="milestone-status ${esc(milestone.status)}">${esc(statusLabel(milestone.status))}</span>${milestone.funding_source === 'test' ? '<span class="test-chip">Test funding</span>' : ''}<h3>${esc(milestone.title)}</h3><p>${esc(milestone.description || 'No additional description.')}</p></div><strong>${esc(formatContractMoney(milestone.amount_minor, milestone.currency))}</strong></header>${criteriaMarkup(milestone)}${nextStep}<dl class="milestone-meta"><div><dt>Due</dt><dd>${esc(date(milestone.due_at))}</dd></div><div><dt>Versions</dt><dd>${versions.length}</dd></div><div><dt>Updated</dt><dd>${esc(date(milestone.updated_at))}</dd></div></dl>${deliverableMarkup(versions)}${note}${submit}<div class="milestone-actions">${buttons}</div></div></article>`;
}

async function renderWorkspace(context) {
  shell(context, state('Opening contract workspace', 'Retrieving milestones, signed deliverables, and activity…'));
  const { supabase, contractId } = context;
  const [contractResult, summaryResult, milestoneResult, eventResult, boardData] = await Promise.all([
    supabase.from('contracts').select('*').eq('id', contractId).maybeSingle(),
    supabase.rpc('contract_workspace_summary', { p_contract_id: contractId }),
    supabase.from('milestones').select('*').eq('contract_id', contractId).order('sequence'),
    supabase.from('contract_events').select('*').eq('contract_id', contractId).order('created_at', { ascending: false }),
    loadBoardData(supabase, contractId),
  ]);
  if (contractResult.error || !contractResult.data) return shell(context, state('Contract unavailable', 'This contract is unavailable or you are not a participant.'));
  const contract = contractResult.data;
  const info = summary(summaryResult.data);
  const milestones = milestoneResult.data || [];
  const milestoneIds = milestones.map((item) => item.id);
  const rows = milestoneIds.length ? (await supabase.from('deliverables').select('*').in('milestone_id', milestoneIds).order('version_number', { ascending: false })).data || [] : [];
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
  const events = (eventResult.data || []).map((event) => `<li><i></i><div><strong>${esc(statusLabel(event.event_type))}</strong><span>${esc(dateTime(event.created_at))}</span>${event.metadata?.reason ? `<p>${esc(event.metadata.reason)}</p>` : ''}</div>${event.to_status ? `<b>${esc(statusLabel(event.to_status))}</b>` : ''}</li>`).join('');
  const editor = context.role === 'client' && ['pending_funding', 'active', 'paused'].includes(contract.status) ? `<section class="milestone-editor" id="wc-editor"><header><div><span>Delivery planning</span><h2 id="wc-editor-title">Create a draft milestone</h2></div><button class="text-button" id="wc-cancel-edit" hidden>Cancel editing</button></header><input type="hidden" id="wc-edit-id"><div class="milestone-form-grid"><label><span>Title</span><input id="wc-title"></label><label><span>Amount (${esc(contract.currency)})</span><input id="wc-amount" type="number" min="0" step="0.01"></label><label><span>Due date</span><input id="wc-due" type="datetime-local"></label><label class="wide"><span>Description</span><textarea id="wc-description" rows="4"></textarea></label></div><p class="milestone-budget" id="wc-budget" aria-live="polite"></p><button class="btn btn-dark" id="wc-save-milestone">Create draft milestone</button></section>` : '';
  const completeAction = actions.includes('complete')
    ? `<button class="primary" data-contract-state="completed" ${canComplete ? '' : 'disabled aria-describedby="wc-completion-guidance"'}>Complete contract</button>${canComplete ? '' : '<small class="contract-action-hint" id="wc-completion-guidance">Resolve every milestone before completing this contract.</small>'}`
    : '';
  const closeGuidance = context.role === 'freelancer' && ['active', 'paused'].includes(contract.status)
    ? '<p class="contract-role-guidance">The client closes this contract after all milestones are approved or otherwise resolved. You can leave a review once it is complete.</p>'
    : '';
  const contractButtons = `${actions.includes('pause') ? '<button data-contract-state="paused">Pause contract</button>' : ''}${actions.includes('resume') ? '<button data-contract-state="active">Resume contract</button>' : ''}${completeAction}<button data-contract-action="message">Open conversation</button>`;
  const danger = `${actions.includes('dispute') ? `<a class="contract-dispute-link" href="#disputes?contract=${encodeURIComponent(contract.id)}">Open dispute</a>` : ''}${actions.includes('cancel') ? '<button data-contract-state="cancelled">Cancel contract</button>' : ''}`;
  shell(context, `<section class="contract-workspace"><div class="contract-breadcrumb"><a href="#contracts">← Your contracts</a><span>Private workspace</span></div><section class="contract-hero"><div><div class="contract-eyebrow"><span class="contract-status ${esc(contract.status)}">${esc(statusLabel(contract.status))}</span><span>${esc(statusLabel(contract.contract_type))} contract</span></div><h1>${esc(contract.title)}</h1><p>${esc(info.company_name || info.client_name || 'GoWorkora client')} with ${esc(info.freelancer_name || 'GoWorkora freelancer')}</p></div><div class="contract-hero-value"><span>Contract value</span><strong>${esc(money(contract))}</strong><small>${esc(contract.currency)} · fee ${contract.platform_fee_rate_basis_points / 100}%</small></div></section>${contract.status === 'disputed' ? `<div class="contract-hold-banner" role="status"><strong>On hold — dispute open</strong><span>Milestone funding, submissions, approvals and releases are paused until GoWorkora resolves the dispute. You can still message each other.</span><a href="#disputes?contract=${encodeURIComponent(contract.id)}">View dispute →</a></div>` : ''}${contract.funding_status === 'test_funded' ? '<div class="test-funding-banner"><strong>Test workflow only</strong><span>No real money has been funded, charged, held, paid, or released.</span></div>' : ''}<div id="wc-alert"></div><div class="contract-layout"><div class="contract-main-column">${board}<section class="contract-section"><header><div><span>Delivery plan</span><h2>Milestones</h2></div></header><div class="milestone-progress"><div role="progressbar" aria-label="Delivery progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}"><span style="width:${progress.percent}%"></span></div><p><strong>${progress.completedCount} of ${progress.totalCount} milestones approved</strong><span>${progress.inProgressCount} in progress · ${esc(formatContractMoney(total, contract.currency))} planned${budget.valueMinor ? ` of ${esc(formatContractMoney(budget.valueMinor, contract.currency))}` : ''}</span></p></div>${context.role === 'client' && contract.status === 'pending_funding' ? `<p class="contract-flow-hint">Create a milestone, request its funding, then ${esc(payCopy.fundingHint)}. The freelancer can start after funding is confirmed.</p>` : ''}${milestoneCards ? `<div class="milestone-list">${milestoneCards}</div>` : '<div class="contract-empty compact"><h3>No milestones yet</h3><p>The client has not added milestones yet.</p></div>'}</section>${editor}<section class="contract-section activity"><header><div><span>Permanent record</span><h2>Contract activity</h2></div></header>${events ? `<ol>${events}</ol>` : '<p class="empty-copy">Contract activity will appear here.</p>'}</section></div><aside class="contract-sidebar"><section><span>Participants</span><dl><div><dt>Client</dt><dd>${esc(info.client_name || 'GoWorkora client')}</dd></div><div><dt>Freelancer</dt><dd>${esc(info.freelancer_name || 'GoWorkora freelancer')}</dd></div><div><dt>Job</dt><dd>${esc(info.job_title || contract.title)}</dd></div></dl>${info.job_slug ? `<a href="#jobs/${esc(info.job_slug)}">View original job →</a>` : ''}</section><section><span>Schedule</span><dl><div><dt>Started</dt><dd>${esc(date(contract.started_at))}</dd></div><div><dt>Deadline</dt><dd>${esc(date(contract.deadline_at))}</dd></div><div><dt>Completed</dt><dd>${esc(date(contract.completed_at))}</dd></div></dl>${actions.includes('deadline') ? `<div class="deadline-editor"><input id="wc-deadline" type="datetime-local" aria-label="Contract deadline" value="${dateInput(contract.deadline_at)}"><button id="wc-save-deadline">Save deadline</button></div>` : ''}</section><section><span>Allowed actions</span><div class="contract-actions">${contractButtons}</div>${closeGuidance}${contract.status === 'completed' ? `<a class="contract-review-link" href="#reviews?contract=${encodeURIComponent(contract.id)}">${context.role === 'client' ? 'Review freelancer' : 'Review client'}</a>` : ''}${danger ? `<label class="contract-reason"><span>Reason for cancellation</span><textarea id="wc-contract-reason" rows="3"></textarea></label><div class="danger-actions">${danger}</div>` : ''}</section><section class="payment-placeholder"><span>Payments</span><strong>${esc(payCopy.sidebarTitle)}</strong><p>${esc(payCopy.sidebarBody)}</p><a href="#payments">Open payment history →</a></section></aside></div></section>`);
  bindWorkspace({ ...context, contract, milestones, drafts });
  bindBoard({ ...context, contract, info });
  startBoardLive({ ...context, contract, info });
  updateMilestoneBudget({ contract, milestones });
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

function criteriaMarkup(milestone) {
  const items = Array.isArray(milestone.acceptance_criteria) ? milestone.acceptance_criteria : [];
  return items.length ? `<div class="milestone-criteria"><span>Done means</span><ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '';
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
    const rows = draft.plan.milestones.map((item, index) => `<article><header><div><span>Milestone ${index + 1} · due ${esc(date(item.due_at))}</span><h4>${esc(item.title)}</h4></div><strong>${esc(formatContractMoney(item.amount_minor, draft.currency))}</strong></header><p>${esc(item.description)}</p>${item.done_means.length ? `<div class="milestone-criteria"><span>Done means</span><ul>${item.done_means.map((check) => `<li>${esc(check)}</li>`).join('')}</ul></div>` : ''}${item.tasks.length ? `<details><summary>${item.tasks.length} tasks · ${esc(hoursText(item.tasks.reduce((sum, task) => sum + Number(task.estimate_hours || 0), 0)))}</summary><ol>${item.tasks.map((task) => `<li>${esc(task.title)} <small>${esc(hoursText(task.estimate_hours))}</small></li>`).join('')}</ol></details>` : ''}</article>`).join('');
    const questions = draft.plan.questions.length ? `<div class="ai-plan-questions"><strong>Worth deciding with the freelancer</strong><ul>${draft.plan.questions.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '';
    return `<section class="ai-plan" id="wc-ai-plan" aria-label="AI drafted plan"><header><span>AI draft · not saved yet</span><h3>Your delivery plan</h3><p>${esc(draft.plan.summary)}</p></header>${questions}<div class="ai-plan-milestones">${rows}</div><footer><button class="primary" data-ai-apply>Use this plan</button><button class="secondary" data-ai-draft>Draft again</button><button class="text-button" data-ai-discard>Discard</button><small>Milestones are added as drafts. You can edit or remove them before requesting funding.</small></footer></section>`;
  }
  const remaining = remainingToPlan(contract, milestones);
  if (!remaining) return '';
  return `<section class="ai-plan ai-plan-offer" id="wc-ai-plan"><div><span>AI planning</span><h3>Turn the job post into a delivery plan</h3><p>Plan the remaining ${esc(formatContractMoney(remaining, contract.currency))} as milestones, each with a "done means" checklist you can check the work against, and the tasks behind it. You review everything before it is saved.</p></div><button class="primary" data-ai-draft ${aiDrafting ? 'disabled' : ''}>${aiDrafting ? 'Drafting your plan… about 30–60 seconds' : 'Draft a plan with AI'}</button></section>`;
}

function boardMarkup(context, contract, info, milestones, data) {
  const board = workBoard({ milestones, tasks: data.tasks, loggedMinutes: data.loggedMinutes });
  const client = info.client_name || 'the client';
  const freelancer = info.freelancer_name || 'the freelancer';
  const hint = context.role === 'freelancer'
    ? `Break each milestone into tasks and move them as you work. ${esc(client)} sees every change as it happens.`
    : `Updated live as ${esc(freelancer)} works. The freelancer moves tasks along; you approve each milestone before payment is released.`;
  const hours = board.estimateHours
    ? `<strong>${hoursText(board.remainingHours)} left</strong><small>of ${hoursText(board.estimateHours)} estimated${board.loggedHours ? ` · ${hoursText(board.loggedHours)} logged` : ''}</small>`
    : `<strong>${board.loggedHours ? `${hoursText(board.loggedHours)} logged` : 'No estimates yet'}</strong><small>Add hours to tasks to see time left</small>`;
  const summary = `<div class="board-summary">
    <article class="board-overall"><span>Overall progress</span><strong>${board.percent}%</strong><div class="board-bar" role="progressbar" aria-label="Overall progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${board.percent}"><span style="width:${board.percent}%"></span></div></article>
    <article><span>Tasks</span><strong>${board.tasksDone} of ${board.tasksTotal} done</strong><small>${board.tasksInProgress} in progress · ${board.tasksTotal - board.tasksDone} left</small></article>
    <article><span>Time</span>${hours}</article>
    <article><span>Money</span><strong>${esc(formatContractMoney(board.releasedMinor, contract.currency))} paid</strong><small>${esc(formatContractMoney(board.escrowMinor, contract.currency))} in escrow · ${esc(formatContractMoney(board.unfundedMinor, contract.currency))} not funded</small></article>
    <article><span>Next due</span><strong>${board.nextDue ? esc(date(board.nextDue.due_at)) : 'No date set'}</strong><small>${board.nextDue ? esc(board.nextDue.title) : 'Add due dates to milestones'}</small></article>
  </div>`;
  const columns = board.milestones.map((row) => {
    const { milestone, tasks, progress } = row;
    const form = canPlanTasks(contract, milestone)
      ? `<details class="board-add"><summary>Add a task</summary><form data-task-form="${esc(milestone.id)}" novalidate><label><span>Task</span><input name="title" maxlength="160" required placeholder="e.g. Draft the homepage wireframe"></label><label><span>Estimated hours</span><input name="hours" type="number" min="0.25" max="1000" step="0.25" inputmode="decimal"></label><label class="wide"><span>Details (optional)</span><textarea name="details" rows="2" maxlength="2000"></textarea></label><button class="primary" type="submit">Add task</button></form></details>`
      : '';
    return `<article class="board-milestone" data-health="${esc(row.health)}"><header><div><h3>${esc(milestone.title)}</h3><span>${esc(statusLabel(milestone.status))} · ${progress.total ? `${progress.done}/${progress.total} tasks` : 'No tasks yet'}${milestone.due_at ? ` · due ${esc(date(milestone.due_at))}` : ''}</span></div><b class="board-health" data-health="${esc(row.health)}">${esc(BOARD_HEALTH_LABELS[row.health])}</b></header><div class="board-bar small" role="progressbar" aria-label="${esc(milestone.title)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${row.percent}"><span style="width:${row.percent}%"></span></div>${tasks.length ? `<ol class="board-tasks">${tasks.map((task) => taskMarkup(context, contract, milestone, task)).join('')}</ol>` : `<p class="board-empty">${context.role === 'freelancer' ? 'Add the steps you will take so the client can follow along.' : 'No tasks yet. You or the freelancer can break this milestone into steps.'}</p>`}${form}</article>`;
  }).join('');
  return `<section class="contract-section work-board" id="wc-board"><header><div><span>Live progress</span><h2>Work board</h2></div><b class="board-health" data-health="${esc(board.health)}">${esc(BOARD_HEALTH_LABELS[board.health])}</b></header><p class="board-hint">${hint}</p>${aiPlanMarkup(context, contract, milestones)}${data.error ? '<p class="board-empty">The work board could not be loaded. Refresh to try again.</p>' : `${summary}${columns ? `<div class="board-milestones">${columns}</div>` : '<p class="board-empty">Add milestones to start planning the work.</p>'}`}</section>`;
}

function boardError(error) {
  const message = String(error?.message ?? error ?? '');
  if (/Only the freelancer|Only the person|Completed tasks stay|while the contract is active|milestone is closed|no longer accepts task/i.test(message)) return message.replace(/^.*?(Only|Completed|Task progress|This)/, '$1') + '.';
  return safeContractError(error, 'The task could not be saved. Please try again.');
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
    if (body?.message) return body.message;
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
    if (result.error || !result.data?.plan) {
      await refreshBoard(context);
      return boardAlert(await functionErrorMessage(result.error, 'The AI assistant could not draft a plan right now. Try again shortly.'));
    }
    aiDraft = { contractId: context.contractId, plan: result.data.plan, currency: result.data.currency };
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
    alert(`Plan added: ${result.data} draft milestones with tasks. Review them, then request funding for the first one.`, true);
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
    boardAlert('Task added to the plan.', true);
  });
  document.querySelectorAll('#wc-board [data-task-status]').forEach((button) => button.onclick = async () => {
    button.disabled = true;
    const result = await supabase.rpc('set_contract_task_status', { p_task_id: button.dataset.taskId, p_status: button.dataset.taskStatus });
    if (result.error) { button.disabled = false; return boardAlert(boardError(result.error)); }
    await refreshBoard(context);
    if (button.dataset.taskStatus === 'done') boardAlert('Task marked done. The client has been notified.', true);
  });
  document.querySelectorAll('#wc-board [data-task-remove]').forEach((button) => button.onclick = async () => {
    if (!await confirmDialog({ title: 'Remove this task?', message: 'It disappears from the plan for both of you.', confirmLabel: 'Remove task', cancelLabel: 'Keep task', tone: 'danger' })) return;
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

function bindWorkspace(context) {
  const { supabase, contractId, milestones, drafts, user } = context;
  document.querySelectorAll('[data-contract-state]').forEach((button) => button.onclick = async () => {
    const next = button.dataset.contractState;
    const reason = document.querySelector('#wc-contract-reason')?.value || '';
    if (['cancelled', 'disputed'].includes(next) && reason.trim().length < 5) return alert('Add a short reason before continuing.');
    const confirmation = {
      completed: { title: 'Complete this contract?', message: 'The contract closes and both sides can leave a review. No further milestones can be added.', confirmLabel: 'Complete contract', cancelLabel: 'Not yet' },
      cancelled: { title: 'Cancel this contract?', message: 'The contract ends for both sides. This cannot be undone.', confirmLabel: 'Cancel contract', cancelLabel: 'Keep contract', tone: 'danger' },
    }[next];
    if (confirmation && !await confirmDialog(confirmation)) return;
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
    await run(context, button, () => supabase.rpc('change_milestone_state', { p_milestone_id: button.dataset.milestone, p_new_status: button.dataset.state, p_reason: reason || null }), (MILESTONE_SUCCESS[button.dataset.state] || `Milestone ${statusLabel(button.dataset.state).toLowerCase()}.`));
  });
  document.querySelectorAll('[data-stripe]').forEach((button) => button.onclick = async () => {
    const action = button.dataset.stripe, milestoneId = button.dataset.paymentMilestone;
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
  const clearEditor = () => { ['#wc-edit-id', '#wc-title', '#wc-amount', '#wc-due', '#wc-description'].forEach((selector) => { const element = document.querySelector(selector); if (element) element.value = ''; }); const title = document.querySelector('#wc-editor-title'); if (title) title.textContent = 'Create a draft milestone'; const save = document.querySelector('#wc-save-milestone'); if (save) save.textContent = 'Create draft milestone'; const cancel = document.querySelector('#wc-cancel-edit'); if (cancel) cancel.hidden = true; updateMilestoneBudget(context); };
  document.querySelectorAll('[data-edit]').forEach((button) => button.onclick = () => { const milestone = milestones.find((item) => item.id === button.dataset.edit); if (!milestone) return; document.querySelector('#wc-edit-id').value = milestone.id; document.querySelector('#wc-title').value = milestone.title; document.querySelector('#wc-amount').value = String(milestone.amount_minor / 100); document.querySelector('#wc-due').value = dateInput(milestone.due_at); document.querySelector('#wc-description').value = milestone.description || ''; document.querySelector('#wc-editor-title').textContent = 'Update draft milestone'; document.querySelector('#wc-save-milestone').textContent = 'Save draft changes'; document.querySelector('#wc-cancel-edit').hidden = false; updateMilestoneBudget(context); document.querySelector('#wc-editor').scrollIntoView({ behavior: 'smooth' }); });
  document.querySelector('#wc-amount')?.addEventListener('input', () => updateMilestoneBudget(context));
  document.querySelector('#wc-cancel-edit')?.addEventListener('click', clearEditor);
  document.querySelector('#wc-save-milestone')?.addEventListener('click', (event) => { const value = { title: document.querySelector('#wc-title').value, amount: document.querySelector('#wc-amount').value, dueAt: document.querySelector('#wc-due').value, description: document.querySelector('#wc-description').value }; const errors = validateMilestoneDraft(value); if (Object.keys(errors).length) return alert(Object.values(errors)[0]); const id = document.querySelector('#wc-edit-id').value; const amount = majorToMinor(value.amount); const due = value.dueAt ? new Date(value.dueAt).toISOString() : null; void run(context, event.currentTarget, () => id ? supabase.rpc('update_draft_milestone', { p_milestone_id: id, p_title: value.title, p_description: value.description, p_amount_minor: amount, p_due_at: due }) : supabase.rpc('create_contract_milestone', { p_contract_id: contractId, p_title: value.title, p_description: value.description, p_amount_minor: amount, p_due_at: due }), id ? 'Draft milestone updated.' : 'Draft milestone created.'); });
  document.querySelectorAll('[data-submit-file]').forEach((input) => input.onchange = () => { const label = input.closest('label').querySelector('strong'); label.textContent = input.files?.[0]?.name || 'Choose deliverable file'; });
  document.querySelectorAll('[data-submit]').forEach((button) => button.onclick = async () => {
    const milestoneId = button.dataset.submit;
    const message = document.querySelector(`[data-submit-message="${milestoneId}"]`)?.value || '';
    const file = document.querySelector(`[data-submit-file="${milestoneId}"]`)?.files?.[0] || null;
    const errors = validateSubmission({ message, file });
    if (Object.keys(errors).length) return alert(Object.values(errors)[0]);
    button.disabled = true;
    let path = null;
    if (file) {
      const extension = file.name.split('.').pop()?.toLowerCase() || 'bin';
      path = `${contractId}/${milestoneId}/${user.id}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage.from('contract-deliverables').upload(path, file, { contentType: file.type, upsert: false });
      if (upload.error) { button.disabled = false; return alert(safeContractError(upload.error)); }
    }
    const result = await supabase.rpc('submit_milestone_work', { p_milestone_id: milestoneId, p_message: message, p_file_path: path, p_file_name: file?.name || null, p_content_type: file?.type || null, p_size_bytes: file?.size || null });
    if (result.error) { if (path) await supabase.storage.from('contract-deliverables').remove([path]); button.disabled = false; return alert(safeContractError(result.error)); }
    await renderWorkspace(context);
    alert('Work submitted for client review.', true);
  });
}
