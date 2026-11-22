// Pure helpers for Control Centre → Finance → Financials. No DOM access here so
// every rule (date ranges, money formatting, growth, CSV, projection method
// wording, expense validation) can be unit-tested in Node.

export const FINANCE_TABS = [
  ['income', 'Income'],
  ['expenses', 'Expenses'],
  ['projection', 'Projected income'],
  ['history', 'Past income'],
  ['accounts', 'By account'],
  ['members', 'By user'],
];

export const FINANCE_RANGE_PRESETS = [
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['quarter', 'This quarter'],
  ['ytd', 'Year to date'],
  ['last_12_months', 'Last 12 months'],
  ['custom', 'Custom'],
];

export const EXPENSE_CATEGORIES = [
  ['hosting', 'Hosting'],
  ['software', 'Software'],
  ['salaries', 'Salaries'],
  ['marketing', 'Marketing'],
  ['legal', 'Legal'],
  ['payment_fees', 'Payment fees'],
  ['other', 'Other'],
];

export const AUTOMATIC_COST_LABELS = {
  promotional_gosparks: 'Free GoSparks granted (at list price)',
  account_credits: 'Promotional account credits',
  chargeback: 'Chargebacks after payout',
  processing_fees: 'Payment processing fees (recorded)',
};

export const ACCOUNT_SORTS = ['name', 'gmv', 'income', 'refunds', 'active_contracts', 'last_payment_at'];
const TAB_KEYS = new Set(FINANCE_TABS.map(([key]) => key));
const PRESET_KEYS = new Set(FINANCE_RANGE_PRESETS.map(([key]) => key));
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** @param {Date} date */
export function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

/** @param {string} value */
function parseIsoDate(value) {
  if (!DATE_PATTERN.test(String(value || ''))) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.valueOf()) || isoDate(date) !== value ? null : date;
}

function utcDate(year, month, day) {
  return new Date(Date.UTC(year, month, day));
}

/**
 * Inclusive UTC date range for a preset.
 * @param {string} preset
 * @param {Date} [today]
 */
export function presetRange(preset, today = new Date()) {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const end = isoDate(utcDate(y, m, today.getUTCDate()));
  switch (preset) {
    case 'last_month':
      return { from: isoDate(utcDate(y, m - 1, 1)), to: isoDate(utcDate(y, m, 0)) };
    case 'quarter':
      return { from: isoDate(utcDate(y, m - (m % 3), 1)), to: end };
    case 'ytd':
      return { from: isoDate(utcDate(y, 0, 1)), to: end };
    case 'last_12_months':
      return { from: isoDate(utcDate(y, m - 11, 1)), to: end };
    case 'this_month':
    default:
      return { from: isoDate(utcDate(y, m, 1)), to: end };
  }
}

/** The equally long period immediately before [from, to]. */
export function previousRange(from, to) {
  const start = parseIsoDate(from);
  const end = parseIsoDate(to);
  if (!start || !end) return null;
  const days = Math.round((end.valueOf() - start.valueOf()) / 86400000) + 1;
  return {
    from: isoDate(new Date(start.valueOf() - days * 86400000)),
    to: isoDate(new Date(start.valueOf() - 86400000)),
  };
}

/** Trend bucket that keeps charts readable for the chosen range. */
export function defaultGranularity(from, to) {
  const start = parseIsoDate(from);
  const end = parseIsoDate(to);
  if (!start || !end) return 'day';
  const days = Math.round((end.valueOf() - start.valueOf()) / 86400000) + 1;
  if (days <= 45) return 'day';
  if (days <= 190) return 'week';
  return 'month';
}

/**
 * Normalise URL query parameters into the Financials view state.
 * @param {Record<string, string>} params
 * @param {Date} [today]
 */
export function parseFinanceParams(params = {}, today = new Date()) {
  const get = (key) => String(params?.[key] ?? '').trim();
  const tab = TAB_KEYS.has(get('tab')) ? get('tab') : 'income';
  let preset = PRESET_KEYS.has(get('range')) ? get('range') : 'this_month';
  let { from, to } = presetRange(preset, today);
  if (preset === 'custom') {
    const customFrom = parseIsoDate(get('from'));
    const customTo = parseIsoDate(get('to'));
    if (customFrom && customTo && customTo >= customFrom && (customTo.valueOf() - customFrom.valueOf()) / 86400000 <= 3700) {
      from = get('from');
      to = get('to');
    } else {
      preset = 'this_month';
      ({ from, to } = presetRange(preset, today));
    }
  }
  const currency = /^[A-Z]{3}$/.test(get('currency').toUpperCase()) ? get('currency').toUpperCase() : 'USD';
  const granularity = ['day', 'week', 'month'].includes(get('grain')) ? get('grain') : defaultGranularity(from, to);
  const horizon = ['30', '90', '180'].includes(get('horizon')) ? Number(get('horizon')) : 90;
  const monthsValue = Number.parseInt(get('months'), 10);
  const months = Number.isFinite(monthsValue) ? Math.min(24, Math.max(1, monthsValue)) : 12;
  const kind = ['all', 'clients', 'company', 'client', 'freelancer'].includes(get('kind')) ? get('kind') : 'all';
  const sort = ACCOUNT_SORTS.includes(get('sort')) ? get('sort') : 'income';
  const dir = get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, Number.parseInt(get('page'), 10) || 1);
  const accountType = ['company', 'client', 'freelancer'].includes(get('type')) ? get('type') : null;
  return {
    tab,
    range: preset,
    from,
    to,
    currency,
    compare: get('compare') !== 'off',
    includeDemo: get('demo') === 'include',
    granularity,
    horizon,
    months,
    kind,
    q: get('q').slice(0, 120),
    sort,
    dir,
    page,
    accountType,
  };
}

/**
 * URL query values for a Financials state (defaults are omitted).
 * @param {ReturnType<typeof parseFinanceParams>} state
 * @param {Partial<ReturnType<typeof parseFinanceParams>>} [changes]
 */
export function financeQuery(state, changes = {}) {
  const next = { ...state, ...changes };
  const query = { tab: next.tab };
  if (next.range !== 'this_month') query.range = next.range;
  if (next.range === 'custom') { query.from = next.from; query.to = next.to; }
  if (next.currency !== 'USD') query.currency = next.currency;
  if (!next.compare) query.compare = 'off';
  if (next.includeDemo) query.demo = 'include';
  if (next.granularity && next.granularity !== defaultGranularity(next.from, next.to)) query.grain = next.granularity;
  if (next.tab === 'projection' && next.horizon !== 90) query.horizon = String(next.horizon);
  if (next.tab === 'history' && next.months !== 12) query.months = String(next.months);
  if (['accounts', 'members'].includes(next.tab)) {
    if (next.kind !== 'all') query.kind = next.kind;
    if (next.q) query.q = next.q;
    if (next.sort !== 'income') query.sort = next.sort;
    if (next.dir !== 'desc') query.dir = next.dir;
    if (next.page > 1) query.page = String(next.page);
    if (next.accountType) query.type = next.accountType;
  }
  return query;
}

/**
 * Format a minor-unit amount in its own currency (never converted).
 * @param {number|string|null|undefined} minor
 * @param {string} currency
 * @param {{ compact?: boolean, signed?: boolean }} [options]
 */
export function formatMinor(minor, currency = 'USD', options = {}) {
  if (minor === null || minor === undefined || minor === '') return '—';
  const amount = Number(minor);
  if (!Number.isFinite(amount)) return '—';
  const code = /^[A-Z]{3}$/.test(String(currency || '')) ? currency : 'USD';
  const value = amount / 100;
  const formatOptions = { style: 'currency', currency: code };
  if (options.compact && Math.abs(value) >= 10000) {
    Object.assign(formatOptions, { notation: 'compact', maximumFractionDigits: 1 });
  }
  if (options.signed) formatOptions.signDisplay = 'exceptZero';
  try {
    return new Intl.NumberFormat('en', formatOptions).format(value);
  } catch {
    return `${value.toFixed(2)} ${code}`;
  }
}

/** Percentage change, or null when there is no meaningful base. */
export function percentChange(current, previous) {
  const now = Number(current) || 0;
  const before = Number(previous) || 0;
  if (before === 0) return null;
  return ((now - before) / Math.abs(before)) * 100;
}

export function formatPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`;
}

/** Rows for one currency, with month-over-month growth of net income. */
export function monthlyGrowth(rows = [], currency = 'USD') {
  const ordered = rows.filter((row) => row.currency === currency).sort((a, b) => String(a.month).localeCompare(String(b.month)));
  return ordered.map((row, index) => {
    const previous = index > 0 ? ordered[index - 1] : null;
    const net = Number(row.net_income_minor) || 0;
    const expenses = Number(row.expenses_minor) || 0;
    return {
      ...row,
      profit_minor: net - expenses,
      growth_percent: previous ? percentChange(net, previous.net_income_minor) : null,
    };
  });
}

/** Totals object for one currency from a per-currency list. */
export function totalsFor(list = [], currency = 'USD') {
  return (Array.isArray(list) ? list : []).find((item) => item?.currency === currency) || null;
}

/** Other currencies that have activity, so the UI can point at them. */
export function otherActiveCurrencies(list = [], currency = 'USD') {
  return [...new Set((Array.isArray(list) ? list : []).map((item) => item?.currency).filter((code) => code && code !== currency))].sort();
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Neutralise spreadsheet formulas.
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * @param {Array<Record<string, unknown>>} rows
 * @param {Array<[string, string]>} columns [key, header]
 */
export function toCsv(rows, columns) {
  const lines = [columns.map(([, header]) => csvCell(header)).join(',')];
  for (const row of rows) lines.push(columns.map(([key]) => csvCell(row?.[key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

const major = (minor) => (Number.isFinite(Number(minor)) ? (Number(minor) / 100).toFixed(2) : '');

/**
 * CSV for one tab's payload. Amounts are exported in major units with the
 * currency in its own column.
 */
export function csvForTab(tab, payload, state) {
  const stamp = `${state?.from || ''}_${state?.to || ''}`.replace(/[^0-9_-]/g, '');
  if (tab === 'income') {
    const rows = (payload?.series || []).map((row) => ({
      period: row.bucket, currency: row.currency, payment_fees: major(row.payment_fees_minor),
      gosparks: major(row.gospark_sales_minor), other: major(row.other_minor),
      net_income: major(row.net_income_minor), gmv: major(row.gmv_minor),
    }));
    return { filename: `goworkora-income_${stamp}.csv`, csv: toCsv(rows, [['period', 'Period start'], ['currency', 'Currency'], ['payment_fees', 'Payment fees'], ['gosparks', 'GoSpark sales'], ['other', 'Other / reversals'], ['net_income', 'Net income'], ['gmv', 'GMV (funded)']]) };
  }
  if (tab === 'expenses') {
    const rows = [];
    for (const group of payload?.expenses || []) {
      for (const [kind, value] of Object.entries(group.automatic || {})) rows.push({ date: '', type: 'Automatic', category: AUTOMATIC_COST_LABELS[kind] || kind, vendor: 'GoWorkora system', description: `${value.quantity} item(s)`, currency: group.currency, amount: major(value.amount_minor) });
    }
    for (const row of payload?.occurrences || []) rows.push({ date: row.occurred_on, type: row.is_recurring ? 'Manual (recurring)' : 'Manual', category: row.category, vendor: row.vendor, description: row.description, currency: row.currency, amount: major(row.amount_minor) });
    return { filename: `goworkora-expenses_${stamp}.csv`, csv: toCsv(rows, [['date', 'Date'], ['type', 'Type'], ['category', 'Category'], ['vendor', 'Vendor'], ['description', 'Description'], ['currency', 'Currency'], ['amount', 'Amount']]) };
  }
  if (tab === 'projection') {
    const rows = (payload?.lines || []).map((line) => ({ line: PROJECTION_LABELS[line.key] || line.key, currency: line.currency, low: major(line.low_minor), expected: major(line.expected_minor), high: major(line.high_minor), method: projectionMethod(line, payload) }));
    return { filename: `goworkora-projection_${payload?.horizon_days || ''}d.csv`, csv: toCsv(rows, [['line', 'Line'], ['currency', 'Currency'], ['low', 'Low'], ['expected', 'Expected'], ['high', 'High'], ['method', 'Method']]) };
  }
  if (tab === 'history') {
    const rows = [];
    for (const code of [...new Set((payload?.rows || []).map((row) => row.currency))]) {
      for (const row of monthlyGrowth(payload.rows, code)) rows.push({ month: String(row.month).slice(0, 7), currency: code, payment_fees: major(row.payment_fees_minor), gosparks: major(row.gospark_sales_minor), other: major(row.other_minor), net_income: major(row.net_income_minor), expenses: major(row.expenses_minor), profit: major(row.profit_minor), gmv: major(row.gmv_minor), growth: row.growth_percent === null ? '' : row.growth_percent.toFixed(1) });
    }
    return { filename: 'goworkora-monthly-income.csv', csv: toCsv(rows, [['month', 'Month'], ['currency', 'Currency'], ['payment_fees', 'Payment fees'], ['gosparks', 'GoSpark sales'], ['other', 'Other / reversals'], ['net_income', 'Net income'], ['expenses', 'Expenses'], ['profit', 'Profit'], ['gmv', 'GMV'], ['growth', 'Net income growth %']]) };
  }
  if (tab === 'accounts') {
    const rows = (payload?.rows || []).map((row) => ({ type: row.account_type, name: row.name, email: row.email, demo: row.is_demo ? 'yes' : 'no', currency: payload.currency, gmv: major(row.gmv_minor), income: major(row.income_minor), refunds: major(row.refunds_minor), active: row.active_contracts, last_payment: row.last_payment_at || '' }));
    return { filename: `goworkora-accounts_${stamp}.csv`, csv: toCsv(rows, [['type', 'Account type'], ['name', 'Name'], ['email', 'Email'], ['demo', 'Demo'], ['currency', 'Currency'], ['gmv', 'GMV / earnings'], ['income', 'Platform income'], ['refunds', 'Refunds'], ['active', 'Active contracts'], ['last_payment', 'Last payment']]) };
  }
  if (tab === 'members' && payload?.account) {
    const rows = [];
    for (const member of payload.members || []) {
      for (const month of member.months || []) rows.push({ account: payload.account.name, member: member.name, email: member.email, role: member.role, month: String(month.month).slice(0, 7), currency: payload.currency, spend: major(month.spend_minor), fees: major(month.fees_minor) });
    }
    return { filename: `goworkora-account-members_${stamp}.csv`, csv: toCsv(rows, [['account', 'Account'], ['member', 'User'], ['email', 'Email'], ['role', 'Role'], ['month', 'Month'], ['currency', 'Currency'], ['spend', 'Spend / earnings'], ['fees', 'Platform income']]) };
  }
  return null;
}

export const PROJECTION_LABELS = {
  milestones: 'Fixed-price milestones on active contracts',
  hourly: 'Hourly contracts',
  gosparks: 'GoSpark sales',
};

/** Plain-English explanation of how a projection line was calculated. */
export function projectionMethod(line, payload = {}) {
  const inputs = line?.inputs || {};
  const currency = line?.currency || 'USD';
  const days = payload?.horizon_days || 90;
  const percent = ((Number(payload?.fee_basis_points) || 1000) / 100).toFixed(1).replace(/\.0$/, '');
  const minimum = formatMinor(payload?.minimum_fee_minor ?? 100, currency);
  if (line?.key === 'milestones') {
    return `We looked at ${inputs.open_milestones || 0} unreleased milestone(s) worth ${formatMinor(inputs.open_value_minor, currency)} on ${inputs.contracts || 0} active contract(s) and applied the ${percent}% platform fee (minimum ${minimum} each), the same rule used when a milestone is released. `
      + `Low counts only milestones whose money is already in escrow (${inputs.escrowed_milestones || 0}). `
      + `Expected adds milestones due in the next ${days} days (${inputs.due_in_window || 0}). `
      + 'High assumes every open milestone, including drafts, is released in time.';
  }
  if (line?.key === 'hourly') {
    return `${inputs.contracts || 0} active hourly contract(s). Expected = the last 4 weeks' average of ${inputs.average_weekly_hours || 0} billable hours a week × hourly rate × ${inputs.weeks || 0} weeks × ${percent}% fee. `
      + `Low is half of that; high uses the weekly hour limit (${inputs.weekly_limit_hours || 0} h) where it is higher than the average.`;
  }
  if (line?.key === 'gosparks') {
    return `GoSpark sales in the last 90 days were ${formatMinor(inputs.trailing_90_day_sales_minor, currency)} from ${inputs.buyers || 0} buyer(s). `
      + `Spread across ${inputs.active_freelancers || 0} active freelancer(s) that is ${formatMinor(inputs.per_freelancer_daily_minor, currency)} per freelancer per day, `
      + `× ${inputs.active_freelancers || 0} freelancers × ${days} days. Low and high are 25% either side.`;
  }
  return '';
}

/** Totals of the projection lines for one currency. */
export function projectionTotals(payload, currency) {
  const lines = (payload?.lines || []).filter((line) => line.currency === currency);
  const sum = (key) => lines.reduce((total, line) => total + (Number(line[key]) || 0), 0);
  const expenses = Number(totalsFor(payload?.recurring_expenses, currency)?.amount_minor) || 0;
  return {
    low: sum('low_minor'),
    expected: sum('expected_minor'),
    high: sum('high_minor'),
    expenses,
    profitLow: sum('low_minor') - expenses,
    profitExpected: sum('expected_minor') - expenses,
    profitHigh: sum('high_minor') - expenses,
  };
}

/**
 * Parse a decimal money string into minor units without floating point drift.
 * @param {string} value
 */
export function parseMoneyToMinor(value) {
  const text = String(value ?? '').trim().replace(/,/g, '');
  const match = text.match(/^(\d{1,12})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}

/**
 * Validate the manual expense form. Returns the RPC arguments when valid.
 * @param {Record<string, string|boolean|null|undefined>} fields
 */
export function validateExpenseForm(fields = {}) {
  const date = String(fields.expense_date || '').trim();
  if (!parseIsoDate(date)) return { ok: false, error: 'Choose the date the expense was incurred.' };
  const category = String(fields.category || '');
  if (!EXPENSE_CATEGORIES.some(([key]) => key === category)) return { ok: false, error: 'Choose an expense category.' };
  const vendor = String(fields.vendor || '').trim();
  if (!vendor || vendor.length > 120) return { ok: false, error: 'Enter a vendor name of up to 120 characters.' };
  const description = String(fields.description || '').trim();
  if (description.length > 1000) return { ok: false, error: 'Keep the description under 1000 characters.' };
  const amount = parseMoneyToMinor(fields.amount);
  if (!amount || amount <= 0) return { ok: false, error: 'Enter an amount greater than zero, for example 49.99.' };
  const currency = String(fields.currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Enter a three-letter currency code such as USD.' };
  const recurring = fields.is_recurring === true || fields.is_recurring === 'on' || fields.is_recurring === 'true';
  const end = String(fields.recurring_end_date || '').trim();
  if (end && !recurring) return { ok: false, error: 'Only recurring expenses can have an end date.' };
  if (end && (!parseIsoDate(end) || end < date)) return { ok: false, error: 'The recurring end date must be on or after the first payment.' };
  const attachment = String(fields.attachment_reference || '').trim();
  if (attachment.length > 500) return { ok: false, error: 'Keep the receipt reference under 500 characters.' };
  return {
    ok: true,
    value: {
      p_expense_date: date,
      p_category: category,
      p_vendor: vendor,
      p_description: description,
      p_amount_minor: amount,
      p_currency: currency,
      p_is_recurring: recurring,
      p_recurring_end_date: recurring && end ? end : null,
      p_attachment_reference: attachment || null,
    },
  };
}

/**
 * Bar/line chart geometry. Returns bars (x, y, width, height in a 0..width,
 * 0..height box) and a nice max for the axis.
 * @param {number[]} values
 * @param {{ width?: number, height?: number, gap?: number }} [box]
 */
export function chartGeometry(values = [], box = {}) {
  const width = box.width || 640;
  const height = box.height || 200;
  const gap = box.gap ?? 4;
  const numbers = values.map((value) => Number(value) || 0);
  const peak = Math.max(0, ...numbers);
  const trough = Math.min(0, ...numbers);
  const niceMax = niceCeiling(peak);
  const niceMin = trough < 0 ? -niceCeiling(-trough) : 0;
  const span = niceMax - niceMin || 1;
  const slot = numbers.length ? width / numbers.length : width;
  const zeroY = height - ((0 - niceMin) / span) * height;
  const bars = numbers.map((value, index) => {
    const y = height - ((Math.max(value, 0) - niceMin) / span) * height;
    const bottom = height - ((Math.min(value, 0) - niceMin) / span) * height;
    return {
      x: index * slot + gap / 2,
      y: Math.min(y, zeroY),
      width: Math.max(1, slot - gap),
      height: Math.max(value === 0 ? 0 : 1, Math.abs(bottom - y)),
      cx: index * slot + slot / 2,
      cy: height - ((value - niceMin) / span) * height,
      value,
    };
  });
  return { bars, max: niceMax, min: niceMin, zeroY, width, height, slot };
}

function niceCeiling(value) {
  if (value <= 0) return 0;
  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * exponent;
}

export function bucketLabel(value, granularity = 'day') {
  const date = parseIsoDate(String(value || '').slice(0, 10));
  if (!date) return String(value || '');
  if (granularity === 'month') return date.toLocaleDateString('en', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  return date.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function safeFinanceError(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || error || '').replace(/\s+/g, ' ').trim();
  if (/recent administrator mfa/i.test(message)) return 'Verify a current authenticator code before changing expenses.';
  if (code === '42501' || /permission/i.test(message)) return 'Your administrator role does not permit that financial operation.';
  if (code === '22023' && message && message.length <= 160 && !/[<>]/.test(message) && !/column|relation|function|syntax/i.test(message)) {
    return /[.!?]$/.test(message) ? message : `${message}.`;
  }
  if (code === 'P0002' || /not found/i.test(message)) return 'That record is no longer available. Refresh and try again.';
  if (/network|fetch/i.test(message)) return 'The secure request could not reach GoWorkora. Check the connection and retry.';
  return 'GoWorkora could not load this financial report. Try again in a moment.';
}
