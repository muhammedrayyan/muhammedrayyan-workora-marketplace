import {
  clearPaymentIdempotencyKey,
  clientEscrowSummary,
  moneyWithCurrency,
  milestonePaymentActions,
  paymentFunctionError,
  paymentIdempotencyKey,
  paymentStatusLabel,
  safePaymentError,
  transactionTotalsByCurrency,
} from './workflow.js?v=fl-pages-20261129';
import { safeStripeNavigationUrl } from '../../shared/security.js?v=fl-pages-20261129';
import { featureBrandButton, featureBrandLink } from '../../shared/site-chrome.js?v=fl-pages-20261129';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { loadPaymentMode, paymentCopy } from '../../shared/payment-mode.js';
import { loadClientCompanyAccess } from '../../shared/client-access.js?v=20260823';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

// Company roles that may see company contracts and milestone payments (matches can_access_contract).
const COMPANY_PAYMENT_ROLES = ['owner', 'admin', 'hiring_manager', 'billing'];

let root = null;
let context = null;
let copy = paymentCopy(true);
const esc = (value) => { const node = document.createElement('span'); node.textContent = value ?? ''; return node.innerHTML; };

function show(html) {
  if (!root) {
    root = document.createElement('div');
    root.className = 'workora-payments-root';
    document.body.classList.add('workora-payments-active');
    document.body.append(root);
  }
  swapView(root, html);
}

export function unmountPaymentsExperience() {
  root?.remove();
  root = null;
  context = null;
  document.body.classList.remove('workora-payments-active');
}

function state(title, message) {
  const chrome = context
    ? paymentHeader(context.role)
    : `<header class="payment-header">${featureBrandLink()}<nav aria-label="Payment page navigation"><a href="/help/earnings-and-payments" data-route="/help/earnings-and-payments">Payment help</a></nav></header>`;
  show(`<main class="payment-app">${chrome}<section class="payment-state"><h1>${esc(title)}</h1><p>${esc(message)}</p></section></main>`);
  if (context) {
    document.querySelector('#wp-home').onclick = context.onHome;
    document.querySelector('#wp-signout').onclick = context.onSignOut;
  }
}

async function roleFor(supabase, user) {
  if (!user) return null;
  const { data } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  return ['client', 'freelancer', 'admin'].includes(data?.role) ? data.role : null;
}

function paymentHeader(role) {
  const navigation = role === 'client'
    ? '<a href="#dashboard/client">Dashboard</a><a href="#jobs/manage">My tasks</a><a href="#contracts">Contracts</a><a class="active" href="#payments">Payments</a><a href="#messages">Messages</a>'
    : role === 'freelancer'
      ? '<a href="#dashboard/freelancer">Dashboard</a><a href="#jobs">Find work</a><a href="#contracts">Contracts</a><a class="active" href="#payments">Earnings</a><a href="/app/reports" data-route="/app/reports">Reports</a>'
      : '<a href="#admin">Admin</a><a class="active" href="#payments">Payment operations</a><a href="#disputes">Disputes</a><a href="#admin/security">Security</a>';
  return `<header class="payment-header">${featureBrandButton('wp-home')}<nav aria-label="Financial workspace navigation">${navigation}</nav><button id="wp-signout">Sign out</button></header>`;
}

export async function mountPaymentsExperience({ supabase, user, onHome, onSignOut }) {
  if (!user) return state('Log in to view payments', 'Payment records are private to contract participants.');
  const role = await roleFor(supabase, user);
  if (!role) return state('Payments unavailable', 'Complete your GoWorkora account first.');
  context = { supabase, user, role, onHome, onSignOut };
  copy = await loadPaymentMode(supabase);
  await renderPayments();
}

async function renderPayments(notice = '', error = '') {
  const { supabase, user, role } = context;
  state('Opening payments', 'Loading only the financial records your account may see…');
  const [transactionsResult, settingsResult, contractsResult] = await Promise.all([
    supabase.from('payment_transactions').select('*').order('created_at', { ascending: false }).limit(100),
    supabase.from('platform_settings').select('key,value').like('key', 'payments.%'),
    supabase.from('contracts').select('*').order('updated_at', { ascending: false }),
  ]);
  if (transactionsResult.error) return state('Payments unavailable', safePaymentError(transactionsResult.error));
  const transactions = transactionsResult.data || [];
  const contracts = contractsResult.data || [];
  // Company recruiters, viewers and members do not handle money: the database hides the
  // company contracts from them, so explain that instead of showing empty totals.
  if (role === 'client' && !contracts.length && !transactions.length) {
    const access = await loadClientCompanyAccess(supabase, user.id).catch(() => null);
    if (access?.companyId && !COMPANY_PAYMENT_ROLES.includes(access.companyRole)) {
      return state('Payments are handled by your company', 'Milestone payments for company contracts are managed by the company owner, administrators, hiring managers and billing members. Ask one of them if you need payment details.');
    }
  }
  const ids = contracts.map((item) => item.id);
  const milestones = ids.length ? (await supabase.from('milestones').select('*').in('contract_id', ids).order('sequence')).data || [] : [];
  const settings = Object.fromEntries((settingsResult.data || []).map((item) => [item.key, item.value]));
  const account = role === 'freelancer' ? (await supabase.from('stripe_connected_accounts').select('*').eq('user_id', user.id).maybeSingle()).data : null;
  const webhooks = role === 'admin' ? (await supabase.from('webhook_events').select('*').order('received_at', { ascending: false }).limit(50)).data || [] : [];
  // Totals per currency: a company paying in AUD sees A$ amounts, never a USD placeholder.
  const totalsByCurrency = transactionTotalsByCurrency(transactions, [...contracts.map((item) => item.currency), ...milestones.map((item) => item.currency)]);
  const metric = (label, key) => `<article><span>${label}</span><strong>${totalsByCurrency.map(([currency, totals]) => esc(moneyWithCurrency(totals[key], currency))).join('<br>')}</strong></article>`;
  // Clients see where their money is now (from milestone states), not lifetime flows.
  const escrow = clientEscrowSummary(milestones);
  const refunded = new Map(totalsByCurrency.map(([currency, totals]) => [currency, totals.refunded]));
  const escrowCurrencies = escrow.length ? escrow : [{ currency: 'USD', heldMinor: 0, releasedMinor: 0, awaitingMinor: 0, awaitingCount: 0 }];
  const clientMetric = (label, note, value, extra = '') => `<article${extra}><span>${esc(label)}</span><strong>${escrowCurrencies.map((row) => esc(moneyWithCurrency(value(row), row.currency))).join('<br>')}</strong><small>${esc(note)}</small></article>`;
  const clientMetrics = [
    clientMetric('In escrow now', 'Funded and held safely until you approve the work.', (row) => row.heldMinor),
    clientMetric('Released to freelancers', 'Paid out for work you approved.', (row) => row.releasedMinor),
    clientMetric('Waiting for you to fund', 'Milestones that can’t start until you fund them.', (row) => row.awaitingMinor, escrow.some((row) => row.awaitingCount) ? ' class="is-due"' : ''),
    clientMetric('Refunded to you', 'Escrow money returned to your card.', (row) => refunded.get(row.currency) || 0),
  ].join('');
  const contractMap = new Map(contracts.map((item) => [item.id, item]));
  // Only the contract client can fund, release or refund (enforced in the database too);
  // company teammates who may view a contract see its milestones without payment buttons.
  const actionRole = (milestone) => (role === 'client' && contractMap.get(milestone.contract_id)?.client_user_id !== user.id ? 'viewer' : role);
  // The payments page shows the latest activity; the full, filterable history
  // lives on /app/reports/transactions so the two pages do not duplicate each other.
  const recent = transactions.slice(0, RECENT_TRANSACTION_LIMIT);
  const history = recent.map((item) => `<article><div><strong>${esc(transactionLabel(item.transaction_type, role))}</strong><small>${esc(contractMap.get(item.contract_id)?.title || 'GoWorkora contract')}</small></div><time datetime="${esc(item.created_at)}">${esc(formatPaymentDate(item.created_at))}</time><span class="payment-status ${esc(item.status)}">${esc(paymentStatusLabel(item.status))}</span>${transactionAmountMarkup(item, role)}</article>`).join('');
  // Only milestones that need the client now: fund, release, or review delivered work.
  // Refunds stay available on the contract page; they are not an everyday next step.
  const reasonFor = (item) => ({ awaiting_funding: 'Fund it so the freelancer can start. The money waits in escrow until you approve the work.', approved: 'You approved this work. Release the payment to pay the freelancer.', submitted: 'The freelancer delivered this. Check it against “done means”, then approve or ask for changes.' })[item.status] || '';
  const needsClient = milestones.filter((item) => actionRole(item) === 'client' && (item.status === 'submitted' || milestonePaymentActions(item, 'client').some((action) => action !== 'refund')));
  const actions = needsClient.map((item) => {
    const contractHref = `/app/contracts/${item.contract_id}`;
    const buttons = item.status === 'submitted'
      ? `<a class="payment-primary" href="${esc(contractHref)}" data-route="${esc(contractHref)}">Review delivery</a>`
      : milestonePaymentActions(item, 'client').filter((action) => action !== 'refund').map((action) => `<button class="payment-primary" data-payment="${action}" data-milestone="${item.id}">${action === 'fund' ? 'Fund milestone' : 'Release payment'}</button>`).join('');
    const refund = milestonePaymentActions(item, 'client').includes('refund') ? `<button class="secondary" data-payment="refund" data-milestone="${item.id}">Request refund</button>` : '';
    return `<article><div><span>${esc(item.status === 'submitted' ? 'Work delivered' : paymentStatusLabel(item.status))}</span><h3>${esc(item.title)}</h3><p>${esc(reasonFor(item))}</p><a class="payment-contract-link" href="${esc(contractHref)}" data-route="${esc(contractHref)}">${esc(contractMap.get(item.contract_id)?.title || 'Open contract')} →</a></div><strong>${esc(moneyWithCurrency(item.amount_minor, item.currency))}</strong><div>${buttons}${refund}</div></article>`;
  }).join('');
  // Funded work in progress: nothing to do, but the refund stays reachable.
  const heldOnly = milestones.filter((item) => actionRole(item) === 'client' && !needsClient.includes(item) && milestonePaymentActions(item, 'client').includes('refund'));
  const heldMarkup = heldOnly.length ? `<details class="payment-held"><summary>Money held in escrow for work in progress (${heldOnly.length})</summary><p>These milestones are funded and being worked on. You don’t need to do anything until the work is delivered. If something has gone wrong, you can ask for the funded amount back.</p><div class="payment-action-list">${heldOnly.map((item) => `<article><div><span>${esc(paymentStatusLabel(item.status))}</span><h3>${esc(item.title)}</h3><a class="payment-contract-link" href="/app/contracts/${esc(item.contract_id)}" data-route="/app/contracts/${esc(item.contract_id)}">${esc(contractMap.get(item.contract_id)?.title || 'Open contract')} →</a></div><strong>${esc(moneyWithCurrency(item.amount_minor, item.currency))}</strong><div><button class="secondary" data-payment="refund" data-milestone="${item.id}">Request refund</button></div></article>`).join('')}</div></details>` : '';
  // A finished account only needs the Stripe dashboard, where bank details can also be changed.
  const payoutReady = Boolean(account?.payouts_enabled && account?.transfers_capability === 'active');
  const accountActions = payoutReady
    ? '<button class="secondary" id="wp-dashboard">View payouts in Stripe</button>'
    : `<button id="wp-connect">${account ? 'Finish payout setup' : 'Connect payout account'}</button>${account ? '<button class="secondary" id="wp-refresh">Refresh status</button>' : ''}`;
  const accountPanel = role === 'freelancer' ? `<section class="payment-panel"><div><span>Payout account</span><h2>${esc(account ? paymentStatusLabel(account.account_status) : 'Not connected')}</h2><p>${payoutReady ? esc(copy.payoutReady) : 'Connect a payout account with Stripe so released milestone payments can reach you. Your bank and identity details stay with Stripe; GoWorkora never stores them.'}</p></div><div class="payment-panel-actions">${accountActions}</div></section>` : '';
  const adminPanel = role === 'admin' ? `<section class="payment-section"><header><div><span>Administrator</span><h2>Payment provider events</h2></div></header><div class="webhook-list">${webhooks.slice(0, 20).map((event) => `<article><div><strong>${esc(event.event_type)}</strong><small>${esc(event.provider_event_id)}</small></div><span class="payment-status ${esc(event.processing_status)}">${esc(paymentStatusLabel(event.processing_status))}</span><time>${esc(new Date(event.received_at).toLocaleString())}</time></article>`).join('')}</div></section>` : '';
  const intro = role === 'client'
    ? 'Fund each milestone into escrow before work starts. You release payment only after you approve the delivered work.'
    : role === 'freelancer'
      ? 'See what clients have funded into escrow and what has been released to you. Payouts reach your bank through Stripe.'
      : 'Escrow funding, releases and refunds across the marketplace.';
  const labels = role === 'client'
    ? ['Funded into escrow', 'Paid to freelancers', 'Platform fees', 'Refunded to you']
    : ['Funded by clients', 'Released to you', 'Platform fees', 'Refunded to clients'];
  const historyLink = role === 'admin' ? '' : '<a class="payment-history-link" href="/app/reports/transactions" data-route="/app/reports/transactions">Full transaction history →</a>';
  show(`<main class="payment-app">${paymentHeader(role)}<section class="payment-shell"><div class="payment-intro"><div>${copy.testMode ? `<span>${esc(copy.badge)}</span>` : '<span>Escrow payments</span>'}<h1>${role === 'client' ? 'Milestone payments' : role === 'freelancer' ? 'Earnings and payouts' : 'Payment operations'}</h1><p>${esc(intro)}</p></div>${copy.testMode ? `<div class="test-mode-lock"><strong>${esc(copy.lockTitle)}</strong><span>${esc(copy.lockBody)}</span></div>` : ''}</div>${notice ? `<div class="payment-alert success" role="status">✓ ${esc(notice)}</div>` : ''}${error ? `<div class="payment-alert error" role="alert">${esc(error)}</div>` : ''}<section class="payment-metrics">${role === 'client' ? clientMetrics : labels.map((label, index) => metric(label, ['funded', 'released', 'fees', 'refunded'][index])).join('')}</section>${role === 'client' ? ESCROW_STEPS : ''}<p class="payment-fee-note">${role === 'freelancer' ? 'GoWorkora’s fee is 10% of each released milestone ($1 minimum). Nothing is charged while money waits in escrow.' : role === 'client' ? 'You pay exactly the agreed amount. GoWorkora’s 10% fee ($1 minimum) comes out of the freelancer’s payout when you release, not on top of what you pay.' : 'Platform fee: 10% of each released milestone, $1 minimum.'}${totalsByCurrency.some(([currency]) => currency !== 'USD') ? ' GoWorkora charges in US dollars; amounts marked with another currency come from older contracts.' : ''}</p>${accountPanel}${role === 'client' ? `<section class="payment-section"><header><div><span>Needs your action</span><h2>${needsClient.length ? `${needsClient.length} milestone${needsClient.length === 1 ? '' : 's'} need${needsClient.length === 1 ? 's' : ''} you` : 'Milestones to fund or release'}</h2></div></header>${actions ? `<div class="payment-action-list">${actions}</div>` : '<div class="payment-empty"><h3>You’re all caught up</h3><p>Milestones to fund, delivered work to review and approved work to pay will appear here.</p><a href="/app/contracts" data-route="/app/contracts">Go to contracts</a></div>'}${heldMarkup}</section>` : ''}<section class="payment-section"><header><div><span>Latest activity</span><h2>Recent payments</h2></div>${transactions.length ? historyLink : ''}</header>${history ? `<div class="transaction-table"><div class="transaction-head"><span>Payment</span><span>Date</span><span>Status</span><span>Amount</span></div>${history}</div>` : `<div class="payment-empty"><h3>No payments yet</h3><p>${role === 'client' ? 'Payments appear here once you fund your first milestone.' : 'Payments appear here once a client funds a milestone on one of your contracts.'}</p></div>`}</section>${adminPanel}${role === 'admin' ? `<section class="payment-safety"><div><span>Configuration</span><h2>Payment settings</h2></div><dl><div><dt>Payments</dt><dd>${settings['payments.enabled'] === true ? 'Enabled' : 'Disabled'}</dd></div><div><dt>Live charges</dt><dd>${settings['payments.live_mode_enabled'] === true ? 'Approval required' : 'Off'}</dd></div></dl></section>` : ''}</section></main>`);
  bindPayments();
}

const RECENT_TRANSACTION_LIMIT = 8;

const ESCROW_STEPS = `<ol class="payment-escrow-steps" aria-label="How milestone payments work">${[
  ['Fund', 'You pay a milestone into escrow before work on it starts.'],
  ['Work', 'The freelancer works and submits the delivery.'],
  ['Approve', 'You check it against “done means”, or ask for changes.'],
  ['Release', 'You release the money and the freelancer is paid.'],
].map(([title, copy], index) => `<li><b>${index + 1}</b><div><strong>${title}</strong><span>${copy}</span></div></li>`).join('')}</ol>`;

function transactionLabel(type, role) {
  if (type === 'funding') return role === 'freelancer' ? 'Milestone funded by client' : 'Milestone funded into escrow';
  if (type === 'release') return role === 'freelancer' ? 'Payment released to you' : 'Payment released';
  if (type === 'refund') return 'Refund';
  return paymentStatusLabel(type);
}

function formatPaymentDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function transactionAmountMarkup(item, role) {
  // Freelancers see what they received; the platform fee sits on its own line.
  if (role === 'freelancer' && item.transaction_type === 'release') {
    return `<strong class="transaction-amount">${esc(moneyWithCurrency(item.net_amount_minor, item.currency))}<small>Received · fee ${esc(moneyWithCurrency(item.platform_fee_minor, item.currency))} of ${esc(moneyWithCurrency(item.amount_minor, item.currency))}</small></strong>`;
  }
  return `<strong>${esc(moneyWithCurrency(item.amount_minor, item.currency))}</strong>`;
}

async function invoke(name, body) {
  const result = await context.supabase.functions.invoke(name, { body });
  if (result.error) { await renderPayments('', safePaymentError(await paymentFunctionError(result.error))); return null; }
  return result.data;
}

function bindPayments() {
  document.querySelector('#wp-home').onclick = context.onHome;
  document.querySelector('#wp-signout').onclick = context.onSignOut;
  document.querySelector('#wp-connect')?.addEventListener('click', async () => {
    const data = await invoke('stripe-connect-account', { refresh: true });
    const onboardingUrl = safeStripeNavigationUrl(data?.onboardingUrl);
    if (onboardingUrl) location.assign(onboardingUrl);
    else if (data?.onboardingUrl) await renderPayments('', 'Stripe returned an unsafe onboarding destination. Please try again.');
    else if (data) await renderPayments(copy.onboardingDone);
  });
  document.querySelector('#wp-refresh')?.addEventListener('click', async () => {
    if (await invoke('stripe-connect-status', {})) await renderPayments('Stripe account status refreshed.');
  });
  document.querySelector('#wp-dashboard')?.addEventListener('click', async () => {
    const data = await invoke('stripe-connect-status', { dashboard: true });
    const dashboardUrl = safeStripeNavigationUrl(data?.dashboardUrl);
    if (dashboardUrl) location.assign(dashboardUrl);
    else if (data?.dashboardUrl) await renderPayments('', 'Stripe returned an unsafe dashboard destination. Please try again.');
    else if (data) await renderPayments('', copy.dashboardUnavailable);
  });
  document.querySelectorAll('[data-payment]').forEach((button) => button.onclick = async () => {
    const action = button.dataset.payment, milestoneId = button.dataset.milestone;
    const row = button.closest('article'), amount = row?.querySelector('strong')?.textContent || 'This amount', title = row?.querySelector('h3')?.textContent || 'this milestone';
    if (action === 'fund' && !await confirmDialog({title:`Fund “${title}”?`,message:`${amount} goes into escrow through Stripe. It is held there until you approve the work, then released to the freelancer. ${copy.checkoutConfirm}`,confirmLabel:'Continue to checkout',cancelLabel:'Not yet'})) return;
    if (action === 'release' && !await confirmDialog({title:`Release ${amount}?`,message:'The freelancer is paid for this approved milestone. GoWorkora’s 10% fee comes out of their share, not yours. Released payments can’t be reversed here.',confirmLabel:'Release payment',cancelLabel:'Not yet'})) return;
    if (action === 'refund' && !await confirmDialog({title:'Refund this milestone?',message:`${amount} is returned to your card and the milestone closes. The freelancer is told. If you disagree with the freelancer about the work, consider messaging them or opening a dispute first.`,confirmLabel:'Refund milestone',cancelLabel:'Keep it in escrow',tone:'danger'})) return;
    button.disabled = true;
    button.textContent = action === 'fund' ? copy.checkoutPreparing : 'Releasing…';
    const name = action === 'fund' ? 'stripe-fund-milestone' : action === 'release' ? 'stripe-release-milestone' : 'stripe-refund-milestone';
    const data = await invoke(name, { milestoneId, idempotencyKey: paymentIdempotencyKey(action, milestoneId) });
    if (!data) return;
    const checkoutUrl = safeStripeNavigationUrl(data.checkoutUrl);
    if (checkoutUrl) location.assign(checkoutUrl);
    else if (data.checkoutUrl) await renderPayments('', 'Stripe returned an unsafe checkout destination. Please try again.');
    else { clearPaymentIdempotencyKey(action, milestoneId); await renderPayments(copy.submitted(paymentStatusLabel(action))); }
  });
}
