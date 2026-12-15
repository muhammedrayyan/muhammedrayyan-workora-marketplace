// Control Centre → Finance → Financials.
// Every figure comes from SECURITY DEFINER RPCs (admin_finance_*) that check
// finance.read first; exports need finance.export and expense changes need
// finance.adjust plus a recent authenticator step-up. Charts are hand-rolled
// inline SVG so the page stays inside the strict Content-Security-Policy.

import {
  AUTOMATIC_COST_LABELS,
  EXPENSE_CATEGORIES,
  FINANCE_RANGE_PRESETS,
  FINANCE_TABS,
  PROJECTION_LABELS,
  bucketLabel,
  chartGeometry,
  csvForTab,
  defaultGranularity,
  financeQuery,
  formatMinor,
  formatPercent,
  monthlyGrowth,
  otherActiveCurrencies,
  parseFinanceParams,
  percentChange,
  presetRange,
  projectionMethod,
  projectionTotals,
  safeFinanceError,
  totalsFor,
  validateExpenseForm,
} from './workflow.js?v=fl-pages-20261129';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';

const ACCOUNT_PAGE_SIZE = 25;
const CATEGORY_LABELS = Object.fromEntries(EXPENSE_CATEGORIES);
const ACCOUNT_TYPE_LABELS = { company: 'Company', client: 'Individual client', freelancer: 'Freelancer' };

function data(result) {
  if (result.error) throw result.error;
  return result.data;
}

function tabRequest(state, routeId) {
  const demo = state.includeDemo;
  switch (state.tab) {
    case 'expenses':
      return ['admin_finance_expenses', { p_from: state.from, p_to: state.to, p_currency: null, p_include_demo: demo }];
    case 'projection':
      return ['admin_finance_projection', { p_horizon_days: state.horizon, p_currency: null, p_include_demo: demo }];
    case 'history':
      return ['admin_finance_monthly', { p_months: state.months, p_currency: null, p_include_demo: demo }];
    case 'accounts':
      return ['admin_finance_accounts', accountArgs(state)];
    case 'members':
      return routeId && state.accountType
        ? ['admin_finance_account_detail', { p_account_type: state.accountType, p_account_id: routeId, p_from: state.from, p_to: state.to, p_currency: state.currency }]
        : ['admin_finance_accounts', accountArgs({ ...state, kind: state.kind === 'all' ? 'company' : state.kind })];
    case 'income':
    default:
      return ['admin_finance_summary', { p_from: state.from, p_to: state.to, p_currency: null, p_include_demo: demo, p_granularity: state.granularity }];
  }
}

function accountArgs(state) {
  return {
    p_kind: state.kind,
    p_query: state.q,
    p_sort: state.sort,
    p_direction: state.dir,
    p_limit: ACCOUNT_PAGE_SIZE,
    p_offset: (state.page - 1) * ACCOUNT_PAGE_SIZE,
    p_from: state.from,
    p_to: state.to,
    p_currency: state.currency,
    p_include_demo: state.includeDemo,
  };
}

function exportParams(state, routeId) {
  return {
    from: state.from,
    to: state.to,
    currency: ['accounts', 'members'].includes(state.tab) ? state.currency : null,
    include_demo: state.includeDemo,
    granularity: state.granularity,
    horizon: state.horizon,
    months: state.months,
    kind: state.kind,
    q: state.q,
    sort: state.sort,
    dir: state.dir,
    account_type: state.accountType,
    account_id: routeId,
  };
}

export async function loadFinanceView({ supabase, route }) {
  const state = parseFinanceParams(route.params || {});
  const [rpc, args] = tabRequest(state, route.id);
  const payload = data(await supabase.rpc(rpc, args)) || {};
  return { state, payload, rpc };
}

// ---------------------------------------------------------------------------
// Markup helpers
// ---------------------------------------------------------------------------

function href(state, changes = {}, id = null) {
  const query = new URLSearchParams(financeQuery(state, changes));
  return `/app/admin/financials${id ? `/${id}` : ''}?${query}`;
}

function routeLink(esc, label, target, className = '', extra = '') {
  return `<a class="${className}" href="${esc(target)}" data-admin-route="${esc(target)}" ${extra}>${label}</a>`;
}

function kpi(esc, label, value, currency, previous, compare, options = {}) {
  const change = compare ? percentChange(value, previous) : null;
  const goodWhenUp = options.goodWhenUp !== false;
  const tone = change === null ? 'neutral' : (change >= 0) === goodWhenUp ? 'up' : 'down';
  return `<article class="fin-kpi${options.highlight ? ' fin-kpi-highlight' : ''}">
    <span>${esc(label)}</span>
    <strong>${esc(formatMinor(value ?? 0, currency))}</strong>
    ${compare ? `<small class="fin-delta fin-delta-${tone}">${change === null ? 'No prior-period figure' : `${esc(formatPercent(change))} vs previous period`}</small>` : ''}
    ${options.note ? `<small>${esc(options.note)}</small>` : ''}
  </article>`;
}

function emptyState(esc, title, body) {
  return `<div class="admin-empty fin-empty"><span aria-hidden="true">◇</span><h2>${esc(title)}</h2><p>${esc(body)}</p></div>`;
}

function tableWrap(esc, label, inner) {
  return `<div class="fin-table-wrap" role="region" aria-label="${esc(label)}" tabindex="0">${inner}</div>`;
}

function money(esc, minor, currency, options) {
  return `<span class="fin-money${Number(minor) < 0 ? ' fin-negative' : ''}">${esc(formatMinor(minor ?? 0, currency, options))}</span>`;
}

function currencyNote(esc, state, list) {
  const others = otherActiveCurrencies(list, state.currency);
  if (!others.length) return '';
  return `<p class="fin-note">Figures are in ${esc(state.currency)} only — currencies are never converted or added together. ${others.map((code) => routeLink(esc, `Switch to ${esc(code)}`, href(state, { currency: code }), 'fin-inline-link')).join(' · ')} to see that activity.</p>`;
}

function demoNote(esc, state) {
  return state.includeDemo
    ? '<p class="fin-note fin-note-demo">Demo accounts are <strong>included</strong>. Turn this off before sharing figures.</p>'
    : '';
}

/** Stacked bar chart (positive parts) with an optional line on the same scale. */
function barChart(esc, { label, buckets, stacks, line = null, currency, granularity, legend }) {
  const totals = buckets.map((_, index) => stacks.reduce((sum, stack) => sum + Math.max(0, Number(stack.values[index]) || 0), 0));
  const lineValues = line ? line.values.map((value) => Number(value) || 0) : [];
  const top = chartGeometry([...totals, ...lineValues]).max || 1;
  const scale = (value) => (Math.max(0, value) / top) * 200;
  const slot = 640 / Math.max(1, buckets.length);
  const barWidth = Math.max(1, slot - (buckets.length > 40 ? 1 : 4));
  const rects = buckets.map((bucket, index) => {
    let offset = 200;
    const title = `${bucketLabel(bucket, granularity)}: ${stacks.map((stack) => `${stack.label} ${formatMinor(stack.values[index], currency)}`).join(', ')}${line ? `, ${line.label} ${formatMinor(line.values[index], currency)}` : ''}`;
    const parts = stacks.map((stack) => {
      const h = scale(Number(stack.values[index]) || 0);
      offset -= h;
      return h > 0 ? `<rect class="${stack.className}" x="${(index * slot + (slot - barWidth) / 2).toFixed(1)}" y="${offset.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${h.toFixed(1)}"></rect>` : '';
    }).join('');
    return `<g><title>${esc(title)}</title><rect class="fin-hit" x="${(index * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="200"></rect>${parts}</g>`;
  }).join('');
  const points = line ? lineValues.map((value, index) => `${(index * slot + slot / 2).toFixed(1)},${(200 - scale(value)).toFixed(1)}`).join(' ') : '';
  const step = Math.max(1, Math.ceil(buckets.length / 8));
  const labels = `<div class="fin-chart-labels" aria-hidden="true">${buckets.map((bucket, index) => `<span>${index % step === 0 ? esc(bucketLabel(bucket, granularity)) : ''}</span>`).join('')}</div>`;
  const peak = totals.reduce((best, value, index) => (value > best.value ? { value, index } : best), { value: 0, index: -1 });
  const summary = `${label}. ${buckets.length} periods. Highest ${peak.index >= 0 ? `${formatMinor(peak.value, currency)} in ${bucketLabel(buckets[peak.index], granularity)}` : 'is zero'}. Exact values are in the table below.`;
  return `<figure class="fin-chart">
    <svg viewBox="0 0 640 200" role="img" aria-label="${esc(summary)}" preserveAspectRatio="none">
      <line class="fin-axis" x1="0" y1="200" x2="640" y2="200"></line>
      <line class="fin-grid" x1="0" y1="100" x2="640" y2="100"></line>
      <line class="fin-grid" x1="0" y1="0.5" x2="640" y2="0.5"></line>
      ${rects}
      ${line ? `<polyline class="fin-line" points="${points}"></polyline>` : ''}
    </svg>
    ${labels}
    <figcaption><span class="fin-axis-max">Top of chart: ${esc(formatMinor(top, currency, { compact: true }))}</span>${legend.map(([className, text]) => `<span><i class="${className}" aria-hidden="true"></i>${esc(text)}</span>`).join('')}</figcaption>
  </figure>`;
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function renderIncome(esc, state, payload) {
  const code = state.currency;
  const totals = totalsFor(payload.totals, code) || {};
  const previous = totalsFor(payload.previous_totals, code) || {};
  const expenses = totalsFor(payload.expenses, code) || {};
  const previousExpenses = totalsFor(payload.previous_expenses, code) || {};
  const profit = (Number(totals.net_income_minor) || 0) - (Number(expenses.total_minor) || 0);
  const previousProfit = (Number(previous.net_income_minor) || 0) - (Number(previousExpenses.total_minor) || 0);
  const series = (payload.series || []).filter((row) => row.currency === code);
  const hasActivity = series.some((row) => Number(row.net_income_minor) || Number(row.gmv_minor)) || Number(totals.refunds_minor);
  const sources = [
    ['Payment fees — freelancer side', totals.payment_fees_freelancer_minor, previous.payment_fees_freelancer_minor, `Platform fee (${((payload.fee_basis_points || 1000) / 100).toFixed(1).replace(/\.0$/, '')}%, min. fee applies) kept from each released milestone.`],
    ['Payment fees — client side', totals.payment_fees_client_minor, previous.payment_fees_client_minor, 'Fees charged to clients on escrow funding. GoWorkora does not charge these today.'],
    ['Spark sales', totals.gospark_sales_minor, previous.gospark_sales_minor, `${totals.gospark_purchases_count || 0} pack purchase(s) completed.`],
    ['Other platform fees', totals.other_fees_minor, previous.other_fees_minor, 'Standalone fee transactions.'],
    ['Fee reversals', totals.fee_reversals_minor, previous.fee_reversals_minor, 'Fees given back when a release was reversed or a fee was refunded.'],
    ['Spark refunds', totals.gospark_refunds_minor, previous.gospark_refunds_minor, 'Spark packs refunded to the buyer.'],
  ];
  return `
    ${currencyNote(esc, state, [...(payload.totals || []), ...(payload.expenses || [])])}
    <section class="fin-kpis" aria-label="Key figures">
      ${kpi(esc, 'Net platform income', totals.net_income_minor, code, previous.net_income_minor, state.compare, { highlight: true, note: 'What GoWorkora keeps after reversals and refunds.' })}
      ${kpi(esc, 'Gross volume (GMV)', totals.gmv_minor, code, previous.gmv_minor, state.compare, { note: 'Client money funded into escrow. Not income.' })}
      ${kpi(esc, 'Released to freelancers', totals.released_minor, code, previous.released_minor, state.compare, { note: 'Gross milestone value released.' })}
      ${kpi(esc, 'Refunded to clients', totals.refunds_minor, code, previous.refunds_minor, state.compare, { goodWhenUp: false, note: 'Escrow returned before release. Not a platform cost.' })}
      ${kpi(esc, 'Expenses', expenses.total_minor, code, previousExpenses.total_minor, state.compare, { goodWhenUp: false, note: 'Automatic costs plus manual expenses.' })}
      ${kpi(esc, 'Profit', profit, code, previousProfit, state.compare, { note: 'Net income − expenses.' })}
    </section>
    <section class="fin-panel">
      <header><h2>Income trend</h2><p>Platform income per ${esc(state.granularity)} in ${esc(code)}, stacked by source. Gross volume is in the trend table below — it is roughly ten times larger, so it is kept off this chart.</p></header>
      ${hasActivity ? barChart(esc, {
    label: `Platform income per ${state.granularity}`,
    buckets: series.map((row) => row.bucket),
    stacks: [
      { label: 'Payment fees', className: 'fin-s1', values: series.map((row) => row.payment_fees_minor) },
      { label: 'Sparks', className: 'fin-s2', values: series.map((row) => row.gospark_sales_minor) },
      { label: 'Other', className: 'fin-s3', values: series.map((row) => row.other_minor) },
    ],
    line: null,
    currency: code,
    granularity: state.granularity,
    legend: [['fin-s1', 'Payment fees'], ['fin-s2', 'Spark sales'], ['fin-s3', 'Other']],
  }) : emptyState(esc, 'No money moved in this period', `There were no ${code} payments, releases or Spark sales between ${state.from} and ${state.to}. Try a longer range${state.includeDemo ? '' : ' or include demo accounts'}.`)}
    </section>
    <section class="fin-panel">
      <header><h2>Income by source</h2><p>Only what the platform keeps counts as income. Escrow and freelancer payouts are shown above as context.</p></header>
      ${tableWrap(esc, 'Income by source', `<table class="fin-table">
        <thead><tr><th scope="col">Source</th><th scope="col" class="fin-num">This period</th>${state.compare ? '<th scope="col" class="fin-num">Previous period</th><th scope="col" class="fin-num">Change</th>' : ''}<th scope="col">How it is counted</th></tr></thead>
        <tbody>${sources.map(([label, value, prior, note]) => `<tr><th scope="row">${esc(label)}</th><td class="fin-num">${money(esc, value || 0, code)}</td>${state.compare ? `<td class="fin-num">${money(esc, prior || 0, code)}</td><td class="fin-num">${esc(formatPercent(percentChange(value, prior)))}</td>` : ''}<td class="fin-muted">${esc(note)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Net platform income</th><td class="fin-num">${money(esc, totals.net_income_minor || 0, code)}</td>${state.compare ? `<td class="fin-num">${money(esc, previous.net_income_minor || 0, code)}</td><td class="fin-num">${esc(formatPercent(percentChange(totals.net_income_minor, previous.net_income_minor)))}</td>` : ''}<td></td></tr></tfoot>
      </table>`)}
    </section>
    ${series.length ? `<section class="fin-panel"><header><h2>Trend data</h2></header>${tableWrap(esc, 'Income trend data', `<table class="fin-table"><thead><tr><th scope="col">Period starting</th><th scope="col" class="fin-num">Payment fees</th><th scope="col" class="fin-num">Sparks</th><th scope="col" class="fin-num">Other</th><th scope="col" class="fin-num">Net income</th><th scope="col" class="fin-num">GMV</th></tr></thead><tbody>${series.map((row) => `<tr><th scope="row">${esc(bucketLabel(row.bucket, state.granularity))}</th><td class="fin-num">${money(esc, row.payment_fees_minor, code)}</td><td class="fin-num">${money(esc, row.gospark_sales_minor, code)}</td><td class="fin-num">${money(esc, row.other_minor, code)}</td><td class="fin-num">${money(esc, row.net_income_minor, code)}</td><td class="fin-num">${money(esc, row.gmv_minor, code)}</td></tr>`).join('')}</tbody></table>`)}</section>` : ''}`;
}

function expenseForm(esc, state, permissions) {
  if (!permissions.includes('finance.adjust')) return '<p class="fin-note">Your role can view expenses. Adding or changing them needs the finance adjust permission.</p>';
  return `<details class="fin-expense-editor" id="fin-expense-editor">
    <summary>Add an expense</summary>
    <form id="fin-expense-form" novalidate>
      <input type="hidden" name="expense_id" value="">
      <div class="fin-form-grid">
        <label><span>Date</span><input type="date" name="expense_date" required></label>
        <label><span>Category</span><select name="category" required>${EXPENSE_CATEGORIES.map(([key, label]) => `<option value="${esc(key)}">${esc(label)}</option>`).join('')}</select></label>
        <label><span>Vendor</span><input name="vendor" maxlength="120" required placeholder="e.g. Supabase"></label>
        <label><span>Amount</span><input name="amount" inputmode="decimal" required placeholder="49.99"></label>
        <label><span>Currency</span><input name="currency" maxlength="3" required value="${esc(state.currency)}" autocapitalize="characters"></label>
        <label class="fin-wide"><span>Description (optional)</span><input name="description" maxlength="1000"></label>
        <label class="fin-check"><input type="checkbox" name="is_recurring"><span>Repeats every month</span></label>
        <label><span>Last month it repeats (optional)</span><input type="date" name="recurring_end_date"></label>
        <label class="fin-wide"><span>Receipt link or reference (optional)</span><input name="attachment_reference" maxlength="500" placeholder="Invoice number or link"></label>
        <label class="fin-wide"><span>Note for the audit history (optional)</span><input name="reason" maxlength="300" placeholder="Why this expense is being recorded or changed"></label>
      </div>
      <p class="fin-muted">Saving asks for a current authenticator code if you have not verified in the last 10 minutes. Every change is written to the audit history.</p>
      <div class="fin-form-actions"><button type="submit" class="fin-primary" id="fin-expense-submit">Save expense</button><button type="button" id="fin-expense-cancel">Cancel</button></div>
    </form>
  </details>`;
}

function renderExpenses(esc, state, payload, permissions) {
  const code = state.currency;
  const expenses = totalsFor(payload.expenses, code) || { automatic: {}, manual: {} };
  const previousExpenses = totalsFor(payload.previous_expenses, code) || {};
  const income = totalsFor(payload.income, code) || {};
  const previousIncome = totalsFor(payload.previous_income, code) || {};
  const profit = (Number(income.net_income_minor) || 0) - (Number(expenses.total_minor) || 0);
  const previousProfit = (Number(previousIncome.net_income_minor) || 0) - (Number(previousExpenses.total_minor) || 0);
  const price = payload.gospark_unit_price;
  const autoNotes = {
    promotional_gosparks: price ? `Welcome grants and administrator top-ups, valued at ${formatMinor(price.unit_price_minor, price.currency)} per Spark (smallest pack's list price).` : 'Welcome grants and administrator top-ups. No active Spark pack sets a list price.',
    account_credits: 'Promotional and goodwill account credits issued by administrators (reversals subtract).',
    chargeback: 'Escrow funding that was charged back after the milestone was already paid out.',
    processing_fees: 'Stripe card-processing fees, recorded automatically from each payment\'s Stripe balance transaction, in the currency Stripe settled in. Fees Stripe returns on refunds subtract; dispute fees add.',
  };
  const autoRows = Object.keys(AUTOMATIC_COST_LABELS).map((kind) => {
    const entry = expenses.automatic?.[kind];
    const missing = kind === 'processing_fees' && !payload.processing_fees_recorded;
    return `<tr><th scope="row">${esc(AUTOMATIC_COST_LABELS[kind])}</th><td class="fin-num">${missing ? '<span class="fin-muted">None yet</span>' : money(esc, entry?.amount_minor || 0, code)}</td><td class="fin-muted">${esc(missing ? 'No Stripe processing fees have been recorded yet. They appear here automatically once card payments settle in Stripe.' : autoNotes[kind])}${entry && kind === 'promotional_gosparks' ? esc(` ${entry.quantity} Sparks.`) : ''}${entry && kind === 'processing_fees' && entry.quantity ? esc(` ${entry.quantity} card payment${entry.quantity === 1 ? '' : 's'}.`) : ''}</td></tr>`;
  }).join('');
  const occurrences = (payload.occurrences || []).filter((row) => row.currency === code);
  const records = (payload.records || []).filter((row) => row.currency === code);
  const canAdjust = permissions.includes('finance.adjust');
  const categories = EXPENSE_CATEGORIES.filter(([key]) => expenses.manual?.[key]);
  const categoryTable = categories.length ? tableWrap(esc, 'Manual expenses by category', `<table class="fin-table"><thead><tr><th scope="col">Category</th><th scope="col" class="fin-num">Payments</th><th scope="col" class="fin-num">Amount</th>${state.compare ? '<th scope="col" class="fin-num">Previous period</th>' : ''}</tr></thead><tbody>${categories.map(([key, label]) => `<tr><th scope="row">${esc(label)}</th><td class="fin-num">${esc(String(expenses.manual[key].quantity))}</td><td class="fin-num">${money(esc, expenses.manual[key].amount_minor, code)}</td>${state.compare ? `<td class="fin-num">${money(esc, previousExpenses.manual?.[key]?.amount_minor || 0, code)}</td>` : ''}</tr>`).join('')}</tbody><tfoot><tr><th scope="row">Total</th><td></td><td class="fin-num">${money(esc, expenses.manual_minor || 0, code)}</td>${state.compare ? `<td class="fin-num">${money(esc, previousExpenses.manual_minor || 0, code)}</td>` : ''}</tr></tfoot></table>`) : '';
  return `
    ${currencyNote(esc, state, [...(payload.expenses || []), ...(payload.income || [])])}
    <section class="fin-kpis" aria-label="Expense figures">
      ${kpi(esc, 'Total expenses', expenses.total_minor || 0, code, previousExpenses.total_minor, state.compare, { goodWhenUp: false, highlight: true })}
      ${kpi(esc, 'Automatic costs', expenses.automatic_minor || 0, code, previousExpenses.automatic_minor, state.compare, { goodWhenUp: false, note: 'Costs the system can see on its own.' })}
      ${kpi(esc, 'Manual expenses', expenses.manual_minor || 0, code, previousExpenses.manual_minor, state.compare, { goodWhenUp: false, note: 'Recurring expenses counted once per month.' })}
      ${kpi(esc, 'Net platform income', income.net_income_minor || 0, code, previousIncome.net_income_minor, state.compare)}
      ${kpi(esc, 'Profit', profit, code, previousProfit, state.compare, { note: 'Net income − total expenses.' })}
    </section>
    <section class="fin-panel">
      <header><h2>Automatic costs</h2><p>Worked out from platform records for ${esc(state.from)} to ${esc(state.to)}.</p></header>
      ${tableWrap(esc, 'Automatic costs', `<table class="fin-table"><thead><tr><th scope="col">Cost</th><th scope="col" class="fin-num">Amount</th><th scope="col">Source</th></tr></thead><tbody>${autoRows}</tbody></table>`)}
    </section>
    <section class="fin-panel">
      <header><h2>Manual expenses in this period</h2><p>Each recurring expense appears once for every month it falls in this range.</p></header>
      ${occurrences.length ? `${categoryTable}<details class="fin-occurrences"${occurrences.length <= 12 ? ' open' : ''}><summary>Every dated payment (${esc(String(occurrences.length))})</summary>${tableWrap(esc, 'Manual expenses in this period', `<table class="fin-table"><thead><tr><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Vendor</th><th scope="col">Description</th><th scope="col" class="fin-num">Amount</th></tr></thead><tbody>${occurrences.map((row) => `<tr><td>${esc(row.occurred_on)}</td><td>${esc(CATEGORY_LABELS[row.category] || row.category)}${row.is_recurring ? ' <span class="fin-tag">Monthly</span>' : ''}</td><th scope="row">${esc(row.vendor)}</th><td class="fin-muted">${esc(row.description || '—')}</td><td class="fin-num">${money(esc, row.amount_minor, row.currency)}</td></tr>`).join('')}</tbody></table>`)}</details>` : emptyState(esc, 'No manual expenses in this period', `Nothing was recorded in ${code} for these dates. Add hosting, software, salaries and other running costs so profit is accurate.`)}
    </section>
    <section class="fin-panel" id="fin-expense-records">
      <header><h2>Expense records</h2><p>The expenses behind the figures above. Recurring records keep repeating until their end month.</p></header>
      ${expenseForm(esc, state, permissions)}
      ${records.length ? tableWrap(esc, 'Expense records', `<table class="fin-table"><thead><tr><th scope="col">First date</th><th scope="col">Vendor</th><th scope="col">Category</th><th scope="col" class="fin-num">Amount</th><th scope="col">Repeats</th><th scope="col">Added by</th>${canAdjust ? '<th scope="col"><span class="sr-only">Actions</span></th>' : ''}</tr></thead><tbody>${records.map((row) => `<tr>
        <td>${esc(row.expense_date)}</td>
        <th scope="row">${esc(row.vendor)}${row.description ? `<small class="fin-muted fin-block">${esc(row.description)}</small>` : ''}${row.attachment_reference ? `<small class="fin-muted fin-block">Receipt: ${esc(row.attachment_reference)}</small>` : ''}</th>
        <td>${esc(CATEGORY_LABELS[row.category] || row.category)}</td>
        <td class="fin-num">${money(esc, row.amount_minor, row.currency)}</td>
        <td>${row.is_recurring ? esc(row.recurring_end_date ? `Monthly until ${row.recurring_end_date}` : 'Monthly, no end') : 'Once'}</td>
        <td class="fin-muted">${esc(row.created_by || 'System')}</td>
        ${canAdjust ? `<td class="fin-actions"><button type="button" data-fin-edit="${esc(row.id)}">Edit</button><button type="button" class="fin-danger" data-fin-delete="${esc(row.id)}" data-fin-vendor="${esc(row.vendor)}">Delete</button></td>` : ''}
      </tr>`).join('')}</tbody></table>`) : emptyState(esc, 'No expense records yet', `No ${code} expenses apply to this period.`)}
    </section>`;
}

function renderProjection(esc, state, payload) {
  const code = state.currency;
  const lines = (payload.lines || []).filter((line) => line.currency === code);
  const totals = projectionTotals(payload, code);
  const otherCurrencies = otherActiveCurrencies(payload.lines, code);
  return `
    ${otherCurrencies.length ? currencyNote(esc, state, payload.lines) : ''}
    <section class="fin-horizon" aria-label="Projection window">
      ${[30, 90, 180].map((days) => routeLink(esc, `Next ${days} days`, href(state, { horizon: days }), `fin-chip${state.horizon === days ? ' active' : ''}`, `aria-current="${state.horizon === days ? 'true' : 'false'}"`)).join('')}
    </section>
    <section class="fin-kpis" aria-label="Projected figures">
      ${kpi(esc, 'Expected income', totals.expected, code, 0, false, { highlight: true, note: `Next ${payload.horizon_days} days.` })}
      ${kpi(esc, 'Low estimate', totals.low, code, 0, false)}
      ${kpi(esc, 'High estimate', totals.high, code, 0, false)}
      ${kpi(esc, 'Recurring expenses due', totals.expenses, code, 0, false, { note: 'Monthly manual expenses in the window.' })}
      ${kpi(esc, 'Expected profit', totals.profitExpected, code, 0, false, { note: `Range ${formatMinor(totals.profitLow, code)} to ${formatMinor(totals.profitHigh, code)}.` })}
    </section>
    <section class="fin-panel">
      <header><h2>How the projection is built</h2><p>Based on today's active contracts, active freelancers and recent Spark buying. Nothing here is guaranteed income.</p></header>
      ${lines.length ? tableWrap(esc, 'Projection lines', `<table class="fin-table fin-projection"><thead><tr><th scope="col">Line</th><th scope="col" class="fin-num">Low</th><th scope="col" class="fin-num">Expected</th><th scope="col" class="fin-num">High</th><th scope="col">Method</th></tr></thead><tbody>${lines.map((line) => `<tr><th scope="row">${esc(PROJECTION_LABELS[line.key] || line.key)}</th><td class="fin-num">${money(esc, line.low_minor, code)}</td><td class="fin-num"><strong>${money(esc, line.expected_minor, code)}</strong></td><td class="fin-num">${money(esc, line.high_minor, code)}</td><td class="fin-method">${esc(projectionMethod(line, payload))}</td></tr>`).join('')}
        <tr><th scope="row">Recurring manual expenses</th><td class="fin-num">${money(esc, -totals.expenses, code)}</td><td class="fin-num">${money(esc, -totals.expenses, code)}</td><td class="fin-num">${money(esc, -totals.expenses, code)}</td><td class="fin-method">Every monthly expense record that falls due in the window, at its recorded amount.</td></tr>
        </tbody><tfoot><tr><th scope="row">Projected profit</th><td class="fin-num">${money(esc, totals.profitLow, code)}</td><td class="fin-num">${money(esc, totals.profitExpected, code)}</td><td class="fin-num">${money(esc, totals.profitHigh, code)}</td><td></td></tr></tfoot></table>`) : emptyState(esc, 'Nothing to project yet', `There are no active ${code} contracts or Spark sales to base a projection on${state.includeDemo ? '' : '. Include demo accounts to see a worked example'}.`)}
    </section>`;
}

function renderHistory(esc, state, payload) {
  const code = state.currency;
  const rows = monthlyGrowth(payload.rows || [], code);
  const hasData = rows.some((row) => Number(row.net_income_minor) || Number(row.expenses_minor) || Number(row.gmv_minor));
  const total = (key) => rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
  return `
    ${currencyNote(esc, state, payload.rows)}
    <section class="fin-horizon" aria-label="Months shown">
      ${[6, 12, 24].map((months) => routeLink(esc, `${months} months`, href(state, { months }), `fin-chip${state.months === months ? ' active' : ''}`, `aria-current="${state.months === months ? 'true' : 'false'}"`)).join('')}
    </section>
    <section class="fin-panel">
      <header><h2>Monthly income</h2><p>Platform income per month by source, with expenses as the gold line.</p></header>
      ${hasData ? barChart(esc, {
    label: 'Monthly platform income',
    buckets: rows.map((row) => row.month),
    stacks: [
      { label: 'Payment fees', className: 'fin-s1', values: rows.map((row) => row.payment_fees_minor) },
      { label: 'Sparks', className: 'fin-s2', values: rows.map((row) => row.gospark_sales_minor) },
      { label: 'Other', className: 'fin-s3', values: rows.map((row) => row.other_minor) },
    ],
    line: { label: 'Expenses', values: rows.map((row) => row.expenses_minor) },
    currency: code,
    granularity: 'month',
    legend: [['fin-s1', 'Payment fees'], ['fin-s2', 'Spark sales'], ['fin-s3', 'Other'], ['fin-line-key', 'Expenses']],
  }) : emptyState(esc, 'No history yet', `No ${code} income or expenses were recorded in the last ${state.months} months.`)}
    </section>
    <section class="fin-panel">
      <header><h2>Month by month</h2><p>Growth compares each month's net income with the month before.</p></header>
      ${tableWrap(esc, 'Month by month income', `<table class="fin-table"><thead><tr><th scope="col">Month</th><th scope="col" class="fin-num">Payment fees</th><th scope="col" class="fin-num">Sparks</th><th scope="col" class="fin-num">Other</th><th scope="col" class="fin-num">Net income</th><th scope="col" class="fin-num">Growth</th><th scope="col" class="fin-num">Expenses</th><th scope="col" class="fin-num">Profit</th><th scope="col" class="fin-num">GMV</th></tr></thead>
      <tbody>${[...rows].reverse().map((row) => `<tr><th scope="row">${esc(bucketLabel(row.month, 'month'))}</th><td class="fin-num">${money(esc, row.payment_fees_minor, code)}</td><td class="fin-num">${money(esc, row.gospark_sales_minor, code)}</td><td class="fin-num">${money(esc, row.other_minor, code)}</td><td class="fin-num"><strong>${money(esc, row.net_income_minor, code)}</strong></td><td class="fin-num ${row.growth_percent === null ? '' : row.growth_percent >= 0 ? 'fin-up' : 'fin-down'}">${esc(formatPercent(row.growth_percent))}</td><td class="fin-num">${money(esc, row.expenses_minor, code)}</td><td class="fin-num">${money(esc, row.profit_minor, code)}</td><td class="fin-num">${money(esc, row.gmv_minor, code)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Total</th><td class="fin-num">${money(esc, total('payment_fees_minor'), code)}</td><td class="fin-num">${money(esc, total('gospark_sales_minor'), code)}</td><td class="fin-num">${money(esc, total('other_minor'), code)}</td><td class="fin-num">${money(esc, total('net_income_minor'), code)}</td><td></td><td class="fin-num">${money(esc, total('expenses_minor'), code)}</td><td class="fin-num">${money(esc, total('profit_minor'), code)}</td><td class="fin-num">${money(esc, total('gmv_minor'), code)}</td></tr></tfoot></table>`)}
    </section>`;
}

function sortHeader(esc, state, key, label, numeric = true) {
  const active = state.sort === key;
  const nextDir = active && state.dir === 'desc' ? 'asc' : 'desc';
  const target = href(state, { sort: key, dir: nextDir, page: 1 });
  return `<th scope="col" class="${numeric ? 'fin-num' : ''}" aria-sort="${active ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${routeLink(esc, `${esc(label)}<span aria-hidden="true">${active ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>`, target, 'fin-sort')}</th>`;
}

function accountTable(esc, state, payload, tab) {
  const rows = payload.rows || [];
  const total = Number(payload.total) || 0;
  const maxPage = Math.max(1, Math.ceil(total / ACCOUNT_PAGE_SIZE));
  const kinds = tab === 'members'
    ? [['company', 'Companies'], ['client', 'Individual clients'], ['freelancer', 'Freelancers']]
    : [['all', 'All accounts'], ['clients', 'Clients (companies + individuals)'], ['company', 'Companies'], ['client', 'Individual clients'], ['freelancer', 'Freelancers']];
  const currentKind = tab === 'members' && state.kind === 'all' ? 'company' : state.kind;
  const filter = `<form class="fin-account-filter" id="fin-account-filter">
    <label><span>Account type</span><select name="kind">${kinds.map(([key, label]) => `<option value="${esc(key)}" ${currentKind === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
    <label><span>Search</span><input name="q" type="search" value="${esc(state.q)}" placeholder="Name or email"></label>
    <button type="submit">Search</button>
  </form>`;
  if (!rows.length) return `${filter}${emptyState(esc, 'No accounts match', state.q ? 'Try a shorter search or another account type.' : `No ${currentKind === 'all' ? '' : `${currentKind} `}accounts exist${state.includeDemo ? '' : ' outside demo data'} yet.`)}`;
  const body = rows.map((row) => {
    const detail = href({ ...state, tab: 'members' }, { tab: 'members', accountType: row.account_type, page: 1 }, row.account_id);
    return `<tr>
      <th scope="row">${routeLink(esc, esc(row.name || 'Unnamed account'), detail, 'fin-account-link')}<small class="fin-muted fin-block">${esc(ACCOUNT_TYPE_LABELS[row.account_type] || row.account_type)}${row.account_type === 'company' ? ` · ${esc(String(row.members))} member(s)` : ''}${row.is_demo ? ' · <span class="fin-tag">Demo</span>' : ''}</small></th>
      <td class="fin-num">${money(esc, row.gmv_minor, payload.currency)}</td>
      <td class="fin-num">${money(esc, row.income_minor, payload.currency)}</td>
      <td class="fin-num">${money(esc, row.refunds_minor, payload.currency)}</td>
      <td class="fin-num">${esc(String(row.active_contracts))}</td>
      <td>${esc(row.last_payment_at ? new Date(row.last_payment_at).toLocaleDateString('en', { dateStyle: 'medium' }) : 'Never')}</td>
    </tr>`;
  }).join('');
  return `${filter}
    <p class="fin-muted">${esc(String(total))} account(s). Amounts are ${esc(payload.currency)} for ${esc(state.from)} to ${esc(state.to)}. For freelancers, “GMV” is the gross value released to them and income includes the Sparks they bought.</p>
    ${tableWrap(esc, 'Accounts', `<table class="fin-table fin-accounts"><thead><tr>${sortHeader(esc, state, 'name', 'Account', false)}${sortHeader(esc, state, 'gmv', 'GMV')}${sortHeader(esc, state, 'income', 'Platform income')}${sortHeader(esc, state, 'refunds', 'Refunds')}${sortHeader(esc, state, 'active_contracts', 'Active contracts')}${sortHeader(esc, state, 'last_payment_at', 'Last payment', false)}</tr></thead><tbody>${body}</tbody></table>`)}
    ${maxPage > 1 ? `<nav class="admin-pagination fin-pagination" aria-label="Account pages">${state.page > 1 ? routeLink(esc, '← Previous', href(state, { page: state.page - 1 })) : '<span aria-hidden="true"></span>'}<span>Page ${esc(String(state.page))} of ${esc(String(maxPage))}</span>${state.page < maxPage ? routeLink(esc, 'Next →', href(state, { page: state.page + 1 })) : '<span aria-hidden="true"></span>'}</nav>` : ''}`;
}

function renderAccounts(esc, state, payload) {
  return `${demoNote(esc, state)}<section class="fin-panel"><header><h2>Accounts</h2><p>Client accounts (companies and individual clients) and freelancer accounts. Open one to see each user's share and month-by-month history.</p></header>${accountTable(esc, state, payload, 'accounts')}</section>`;
}

function renderAccountDetail(esc, state, payload) {
  const account = payload.account || {};
  const totals = payload.totals || {};
  const code = payload.currency || state.currency;
  const months = payload.months || [];
  const members = payload.members || [];
  const isFreelancer = account.account_type === 'freelancer';
  const back = href({ ...state, tab: 'members' }, { tab: 'members', accountType: null, kind: account.account_type || 'company' });
  return `
    <p>${routeLink(esc, '← All accounts', back, 'fin-inline-link')}</p>
    <section class="fin-account-head">
      <div><span>${esc(ACCOUNT_TYPE_LABELS[account.account_type] || 'Account')}${account.is_demo ? ' · Demo' : ''}</span><h2>${esc(account.name || 'Account')}</h2><p class="fin-muted">${esc(account.email || '')}</p></div>
    </section>
    <section class="fin-kpis" aria-label="Account figures">
      ${kpi(esc, isFreelancer ? 'Released to this freelancer' : 'GMV (funded)', isFreelancer ? totals.released_minor : totals.gmv_minor, code, 0, false, { highlight: true, note: `${state.from} to ${state.to}` })}
      ${kpi(esc, 'Platform income generated', totals.income_minor, code, 0, false, { note: isFreelancer ? 'Fees on their releases plus Sparks bought.' : 'Fees on releases from this account’s contracts.' })}
      ${kpi(esc, 'Refunds', totals.refunds_minor, code, 0, false)}
      <article class="fin-kpi"><span>Contracts</span><strong>${esc(String(totals.contracts || 0))}</strong><small>${esc(String(totals.active_contracts || 0))} active now</small><small>Last payment ${esc(totals.last_payment_at ? new Date(totals.last_payment_at).toLocaleDateString('en', { dateStyle: 'medium' }) : 'never')}</small></article>
    </section>
    <section class="fin-panel">
      <header><h2>Last 12 months</h2><p>Platform income generated by this account each month (${esc(code)}).</p></header>
      ${months.some((row) => Number(row.income_minor) || Number(row.gmv_minor) || Number(row.released_minor)) ? barChart(esc, {
    label: 'Platform income from this account',
    buckets: months.map((row) => row.month),
    stacks: [{ label: 'Platform income', className: 'fin-s1', values: months.map((row) => row.income_minor) }],
    line: null,
    currency: code,
    granularity: 'month',
    legend: [['fin-s1', 'Platform income']],
  }) : emptyState(esc, 'No payments in the last 12 months', `This account has no ${code} payments yet.`)}
    </section>
    <section class="fin-panel">
      <header><h2>${isFreelancer ? 'Freelancer' : 'By user in this account'}</h2><p>${isFreelancer ? 'Contracts, earnings and the fees they generated.' : 'Each company member’s tasks, contracts, spend and the fees their contracts generated in the selected period.'}</p></header>
      ${members.length ? tableWrap(esc, 'Users in this account', `<table class="fin-table"><thead><tr><th scope="col">User</th><th scope="col">Role</th>${isFreelancer ? '' : '<th scope="col" class="fin-num">Tasks posted</th>'}<th scope="col" class="fin-num">Contracts</th><th scope="col" class="fin-num">${isFreelancer ? 'Earned (gross)' : 'Spend'}</th><th scope="col" class="fin-num">Fees generated</th><th scope="col"><span class="sr-only">History</span></th></tr></thead><tbody>${members.map((member) => `<tr>
        <th scope="row">${esc(member.name || 'Unnamed')}<small class="fin-muted fin-block">${esc(member.email || '')}</small></th>
        <td>${esc(String(member.role || '').replace(/_/g, ' '))}${member.status && member.status !== 'active' ? ` <span class="fin-tag">${esc(member.status)}</span>` : ''}</td>
        ${isFreelancer ? '' : `<td class="fin-num">${esc(String(member.jobs_posted || 0))}</td>`}
        <td class="fin-num">${esc(String(member.contracts || 0))}<small class="fin-muted fin-block">${esc(String(member.active_contracts || 0))} active</small></td>
        <td class="fin-num">${money(esc, member.spend_minor, code)}</td>
        <td class="fin-num">${money(esc, member.fees_minor, code)}</td>
        <td><button type="button" data-fin-member="${esc(member.user_id)}">Monthly history</button></td>
      </tr>`).join('')}</tbody></table>`) : emptyState(esc, 'No users', 'This account has no members or contracts yet.')}
    </section>
    <dialog class="fin-drawer" id="fin-member-drawer" aria-labelledby="fin-member-title"><form method="dialog"><button type="submit" class="fin-drawer-close" aria-label="Close monthly history">×</button></form><div id="fin-member-body"></div></dialog>`;
}

function renderMembers(esc, state, payload, routeId) {
  if (routeId && payload.account) return renderAccountDetail(esc, state, payload);
  return `${demoNote(esc, state)}<section class="fin-panel"><header><h2>Choose an account</h2><p>Pick a company to see every member's share, or a client or freelancer to see their own month-by-month history.</p></header>${accountTable(esc, state, payload, 'members')}</section>`;
}

function controlsMarkup(esc, state, payload, permissions) {
  const currencies = [...new Set([...(payload.currencies || []), state.currency])].sort();
  const showRange = !['projection', 'history'].includes(state.tab);
  return `<form class="fin-controls" id="fin-controls" aria-label="Report filters">
    ${showRange ? `<label><span>Date range</span><select name="range">${FINANCE_RANGE_PRESETS.map(([key, label]) => `<option value="${esc(key)}" ${state.range === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
    <label class="fin-custom" ${state.range === 'custom' ? '' : 'hidden'}><span>From</span><input type="date" name="from" value="${esc(state.from)}"></label>
    <label class="fin-custom" ${state.range === 'custom' ? '' : 'hidden'}><span>To</span><input type="date" name="to" value="${esc(state.to)}"></label>` : ''}
    <label><span>Currency</span><select name="currency">${currencies.map((code) => `<option value="${esc(code)}" ${code === state.currency ? 'selected' : ''}>${esc(code)}</option>`).join('')}</select></label>
    ${state.tab === 'income' ? `<label><span>Trend by</span><select name="grain">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([key, label]) => `<option value="${key}" ${state.granularity === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>` : ''}
    ${['income', 'expenses'].includes(state.tab) ? `<label class="fin-check"><input type="checkbox" name="compare" ${state.compare ? 'checked' : ''}><span>Compare to previous period</span></label>` : ''}
    <label class="fin-check"><input type="checkbox" name="demo" ${state.includeDemo ? 'checked' : ''}><span>Include demo accounts</span></label>
    <div class="fin-control-actions">
      <button type="submit" class="fin-primary" id="fin-apply">Apply</button>
      ${permissions.includes('finance.export') ? '<button type="button" id="fin-export">Export CSV</button>' : ''}
    </div>
    <p class="fin-range-label">${showRange ? `${esc(state.from)} → ${esc(state.to)} (UTC)` : ''}${showRange && state.compare && ['income', 'expenses'].includes(state.tab) && payload.previous_range ? ` · compared with ${esc(payload.previous_range.from)} → ${esc(payload.previous_range.to)}` : ''}</p>
  </form>`;
}

export function renderFinancials({ route, view, permissions = [], esc }) {
  const { state, payload } = view;
  const tabs = `<nav class="fin-tabs" aria-label="Financial reports">${FINANCE_TABS.map(([key, label]) => routeLink(esc, esc(label), href(state, { tab: key, page: 1, accountType: null }), key === state.tab ? 'active' : '', `aria-current="${key === state.tab ? 'page' : 'false'}"`)).join('')}</nav>`;
  let body;
  if (state.tab === 'expenses') body = renderExpenses(esc, state, payload, permissions);
  else if (state.tab === 'projection') body = renderProjection(esc, state, payload);
  else if (state.tab === 'history') body = renderHistory(esc, state, payload);
  else if (state.tab === 'accounts') body = renderAccounts(esc, state, payload);
  else if (state.tab === 'members') body = renderMembers(esc, state, payload, route.id);
  else body = renderIncome(esc, state, payload);
  const demo = ['income', 'expenses', 'projection', 'history'].includes(state.tab) ? demoNote(esc, state) : '';
  return `<section class="fin-root" data-fin-tab="${esc(state.tab)}">${tabs}${controlsMarkup(esc, state, payload, permissions)}${demo}<div class="fin-body" id="fin-body" aria-live="polite">${body}</div></section>`;
}

// ---------------------------------------------------------------------------
// Behaviour
// ---------------------------------------------------------------------------

function downloadCsv(filename, csv) {
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function memberHistoryMarkup(esc, member, code) {
  const months = member.months || [];
  return `<span class="fin-drawer-kicker">Monthly history · ${esc(code)}</span><h2 id="fin-member-title">${esc(member.name || 'User')}</h2><p class="fin-muted">${esc(member.email || '')}</p>
    ${tableWrap(esc, 'Monthly history', `<table class="fin-table"><thead><tr><th scope="col">Month</th><th scope="col" class="fin-num">Spend / earnings</th><th scope="col" class="fin-num">Fees generated</th></tr></thead><tbody>${[...months].reverse().map((row) => `<tr><th scope="row">${esc(bucketLabel(row.month, 'month'))}</th><td class="fin-num">${esc(formatMinor(row.spend_minor, code))}</td><td class="fin-num">${esc(formatMinor(row.fees_minor, code))}</td></tr>`).join('')}</tbody></table>`)}`;
}

export function bindFinancials({ route, view, supabase, onNavigate, onReload, onHighRisk, onError, onNotice, esc }) {
  const { state, payload } = view;
  const controls = document.querySelector('#fin-controls');
  const rangeSelect = controls?.querySelector('select[name="range"]');
  rangeSelect?.addEventListener('change', () => {
    const custom = rangeSelect.value === 'custom';
    controls.querySelectorAll('.fin-custom').forEach((label) => { label.hidden = !custom; });
    if (custom) controls.querySelector('input[name="from"]')?.focus();
  });
  controls?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(controls);
    const range = rangeSelect ? String(form.get('range') || state.range) : state.range;
    const next = {
      ...state,
      range,
      currency: String(form.get('currency') || state.currency),
      compare: controls.querySelector('input[name="compare"]') ? form.get('compare') === 'on' : state.compare,
      includeDemo: form.get('demo') === 'on',
      page: 1,
    };
    if (range === 'custom') {
      const from = String(form.get('from') || '');
      const to = String(form.get('to') || '');
      if (!from || !to || to < from) return onError('Choose a start date on or before the end date.');
      next.from = from;
      next.to = to;
    } else {
      Object.assign(next, presetRange(range));
    }
    const grain = String(form.get('grain') || '');
    // A newly chosen range gets its natural trend size unless the trend select was changed.
    const sameDates = next.from === state.from && next.to === state.to;
    next.granularity = grain && (grain !== state.granularity || sameDates) ? grain : (sameDates ? state.granularity : defaultGranularity(next.from, next.to));
    const apply = document.querySelector('#fin-apply');
    if (apply) { apply.textContent = 'Loading…'; apply.setAttribute('disabled', ''); }
    controls.setAttribute('aria-busy', 'true');
    onNavigate(href(next, {}, route.id));
  });

  document.querySelector('#fin-account-filter')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onNavigate(href(state, { kind: String(form.get('kind') || 'all'), q: String(form.get('q') || '').trim().slice(0, 120), page: 1 }));
  });

  document.querySelector('#fin-export')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.setAttribute('disabled', '');
    button.textContent = 'Preparing…';
    try {
      const exportTab = state.tab === 'members' && !route.id ? 'accounts' : state.tab === 'members' ? 'account' : state.tab;
      const exported = data(await supabase.rpc('admin_finance_export', { p_tab: exportTab, p_params: exportParams(state, route.id) }));
      const file = csvForTab(state.tab === 'members' && !route.id ? 'accounts' : state.tab, exported, state);
      if (!file) throw new Error('Nothing to export');
      downloadCsv(file.filename, file.csv);
      button.textContent = 'Exported';
    } catch (error) {
      onError(safeFinanceError(error));
    } finally {
      setTimeout(() => { button.removeAttribute('disabled'); button.textContent = 'Export CSV'; }, 1200);
    }
  });

  // Expenses -----------------------------------------------------------------
  const editor = document.querySelector('#fin-expense-editor');
  const expenseForm = document.querySelector('#fin-expense-form');
  const resetForm = () => {
    if (!expenseForm) return;
    expenseForm.reset();
    expenseForm.elements.namedItem('expense_id').value = '';
    expenseForm.elements.namedItem('currency').value = state.currency;
    expenseForm.elements.namedItem('expense_date').value = new Date().toISOString().slice(0, 10);
    editor.querySelector('summary').textContent = 'Add an expense';
    document.querySelector('#fin-expense-submit').textContent = 'Save expense';
  };
  if (expenseForm) resetForm();
  document.querySelector('#fin-expense-cancel')?.addEventListener('click', () => { resetForm(); editor.open = false; });
  document.querySelectorAll('[data-fin-edit]').forEach((button) => button.addEventListener('click', () => {
    const record = (payload.records || []).find((row) => row.id === button.dataset.finEdit);
    if (!record || !expenseForm) return;
    const set = (name, value) => { const field = expenseForm.elements.namedItem(name); if (field) field.value = value ?? ''; };
    set('expense_id', record.id);
    set('expense_date', record.expense_date);
    set('category', record.category);
    set('vendor', record.vendor);
    set('amount', (Number(record.amount_minor) / 100).toFixed(2));
    set('currency', record.currency);
    set('description', record.description);
    set('recurring_end_date', record.recurring_end_date);
    set('attachment_reference', record.attachment_reference);
    expenseForm.elements.namedItem('is_recurring').checked = Boolean(record.is_recurring);
    editor.querySelector('summary').textContent = `Edit expense: ${record.vendor}`;
    document.querySelector('#fin-expense-submit').textContent = 'Save changes';
    editor.open = true;
    editor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    expenseForm.elements.namedItem('vendor').focus();
  }));
  expenseForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(expenseForm);
    const fields = Object.fromEntries(form.entries());
    fields.is_recurring = form.get('is_recurring') === 'on';
    const result = validateExpenseForm(fields);
    if (!result.ok) return onError(result.error);
    const expenseId = String(form.get('expense_id') || '') || null;
    const reason = String(form.get('reason') || '').trim();
    void onHighRisk(async () => {
      data(await supabase.rpc('admin_finance_save_expense', {
        p_expense_id: expenseId,
        ...result.value,
        p_reason: reason.length >= 10 ? reason : (expenseId ? 'Updated a manual business expense' : 'Recorded a manual business expense'),
      }));
      onNotice(expenseId ? 'Expense updated. Reports now include the change.' : 'Expense saved. Reports now include it.');
      await onReload();
    });
  });
  document.querySelectorAll('[data-fin-delete]').forEach((button) => button.addEventListener('click', async () => {
    const confirmed = await confirmDialog({
      title: 'Delete this expense?',
      message: `${button.dataset.finVendor || 'This expense'} will be removed from every report. The record is kept in the audit history.`,
      confirmLabel: 'Delete expense',
      tone: 'danger',
    });
    if (!confirmed) return;
    void onHighRisk(async () => {
      data(await supabase.rpc('admin_finance_delete_expense', { p_expense_id: button.dataset.finDelete, p_reason: 'Removed a manual business expense' }));
      onNotice('Expense deleted.');
      await onReload();
    });
  }));

  // Member history drawer ------------------------------------------------------
  const drawer = /** @type {HTMLDialogElement|null} */ (document.querySelector('#fin-member-drawer'));
  document.querySelectorAll('[data-fin-member]').forEach((button) => button.addEventListener('click', () => {
    const member = (payload.members || []).find((row) => row.user_id === button.dataset.finMember);
    if (!member || !drawer) return;
    drawer.querySelector('#fin-member-body').innerHTML = memberHistoryMarkup(esc, member, payload.currency || state.currency);
    drawer.showModal();
  }));
  drawer?.addEventListener('click', (event) => { if (event.target === drawer) drawer.close(); });
}
