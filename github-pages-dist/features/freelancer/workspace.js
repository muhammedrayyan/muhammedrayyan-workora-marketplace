import { ENTRY_FIELDS, bindTimesheetEntries, formatDuration, lastWeekStart, timesheetCsv, timesheetEntriesMarkup, timesheetError, timesheetFileName, timesheetTotals, validateTimesheetEntry } from "../../shared/timesheet.js?v=fl-pages-20261129";
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

const TRANSACTION_PAGE_SIZE = 40;
const WORK_DIARY_PAGE_SIZE = 50;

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
  if (message.includes("work_diary_entries") || message.includes("does not exist")) {
    return "The timesheet is not available yet. Please try again later or contact support.";
  }
  if (message.includes("row-level security") || message.includes("permission") || message.includes("42501")) {
    return "Your account does not have permission to access that record.";
  }
  if (message.includes("hourly contract") || message.includes("active contract")) {
    return "Time can only be recorded against your own active hourly contract.";
  }
  if (message.includes("network") || message.includes("fetch")) {
    return "The connection was interrupted. Check your internet connection and try again.";
  }
  return fallback;
}

function formatMoney(amountMinor, currency = "USD") {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(amountMinor || 0) / 100);
}

function humanStatus(value) {
  const text = String(value || "unknown").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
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

function localDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatWorkDuration(minutes) {
  const safeMinutes = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(safeMinutes / 60);
  const remainder = safeMinutes % 60;
  if (!hours) return `${remainder}m`;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function validateWorkDiaryEntry({ contractId, workDate, hours, memo }) {
  const errors = {};
  const numericHours = Number(hours);
  if (!contractId) errors.contractId = "Choose an active hourly contract.";
  if (!workDate) errors.workDate = "Choose the date the work was completed.";
  else if (workDate > localDateValue()) {
    errors.workDate = "Time cannot be dated in the future.";
  }
  if (!Number.isFinite(numericHours) || numericHours <= 0 || numericHours > 24) {
    errors.hours = "Enter more than 0 and no more than 24 hours.";
  }
  const trimmedMemo = String(memo || "").trim();
  if (trimmedMemo.length < 3 || trimmedMemo.length > 2000) {
    errors.memo = "Describe the completed work in 3 to 2,000 characters.";
  }
  return errors;
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export function buildTransactionCsv(transactions, contracts = []) {
  const contractMap = new Map(contracts.map((contract) => [contract.id, contract.title]));
  const rows = [
    ["Date", "Type", "Status", "Contract", "Gross amount", "Platform fee", "Net amount", "Currency", "Reference"],
    ...transactions.map((transaction) => [
      transaction.processed_at || transaction.created_at,
      transaction.transaction_type,
      transaction.status,
      contractMap.get(transaction.contract_id) || "Contract unavailable",
      Number(transaction.amount_minor || 0) / 100,
      Number(transaction.platform_fee_minor || 0) / 100,
      Number(transaction.net_amount_minor || 0) / 100,
      transaction.currency,
      transaction.provider_reference || transaction.id,
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function buildWorkDiaryCsv(entries, contracts = []) {
  const contractMap = new Map(contracts.map((contract) => [contract.id, contract.title]));
  const rows = [
    ["Work date", "Contract", "Minutes", "Hours", "Memo", "Billable", "Status"],
    ...entries.map((entry) => [
      entry.work_date,
      contractMap.get(entry.contract_id) || "Contract unavailable",
      entry.minutes,
      (Number(entry.minutes || 0) / 60).toFixed(2),
      entry.memo,
      entry.billable ? "Yes" : "No",
      entry.status,
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function downloadFile(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// Inline errors for a plain form: marks each named control, links the message
// with aria-describedby and moves focus to the first one.
export function showFormErrors(form, errors) {
  clearFormErrors(form);
  let first = null;
  for (const [name, message] of Object.entries(errors)) {
    const control = form.elements?.namedItem?.(name);
    if (!control || !message) continue;
    const note = document.createElement("small");
    note.className = "freelancer-field-error";
    note.id = `${form.id || "form"}-${name}-error`;
    note.textContent = message;
    (control.closest("label") || control.parentElement).append(note);
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", note.id);
    first ||= control;
  }
  first?.focus();
  return Boolean(first);
}

export function clearFormErrors(form, control = null) {
  const controls = control ? [control] : [...form.querySelectorAll('[aria-invalid="true"]')];
  for (const node of controls) {
    const id = node.getAttribute("aria-describedby");
    if (id) form.querySelector(`#${CSS.escape(id)}`)?.remove();
    node.removeAttribute("aria-invalid");
    node.removeAttribute("aria-describedby");
  }
}

function setStatus(root, message, kind = "info") {
  const target = root.querySelector("#freelancer-workspace-status");
  if (!target) return;
  target.innerHTML = message
    ? `<div class="pages-account-status ${kind}" role="${kind === "error" ? "alert" : "status"}">${escapeHtml(message)}</div>`
    : "";
}

function renderShell(context, title, eyebrow, body) {
  swapView(context.root, context.shell(title, eyebrow, `
    <div id="freelancer-workspace-status" aria-live="polite"></div>
    ${body}
  `, { role: context.role, path: context.path }));
  context.bindRoutes(context.root, context.onNavigate);
}

function reportNavigation(activePath) {
  const links = [
    ["Overview", "/app/reports"],
    ["Transactions", "/app/reports/transactions"],
    ["Receipts & statements", "/app/reports/invoices"],
    ["Timesheet", "/app/timesheet"],
    ["Payout settings", "/app/settings/payouts"],
  ];
  return `<nav class="freelancer-report-tabs" aria-label="Freelancer reports">
    ${links.map(([label, path]) => `<a href="${path}" data-account-route="${path}"${activePath === path ? ' class="active" aria-current="page"' : ""}>${label}</a>`).join("")}
  </nav>`;
}

async function loadFinancialSummary(supabase) {
  const { data, error } = await supabase.rpc("freelancer_financial_summary");
  if (error) throw error;
  return data || [];
}

async function loadContracts(supabase, userId) {
  const { data, error } = await supabase
    .from("contracts")
    .select("id,title,contract_type,currency,hourly_rate_minor,status,started_at,completed_at")
    .eq("freelancer_user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(150);
  if (error) throw error;
  return data || [];
}

async function loadTransactions(supabase, userId, page, filters = {}) {
  const from = page * TRANSACTION_PAGE_SIZE;
  let query = supabase
    .from("payment_transactions")
    .select("id,contract_id,milestone_id,transaction_type,provider,provider_reference,amount_minor,platform_fee_minor,net_amount_minor,currency,status,processed_at,created_at", { count: "exact" })
    .eq("payee_user_id", userId)
    .order("created_at", { ascending: false })
    .range(from, from + TRANSACTION_PAGE_SIZE - 1);
  if (filters.type) query = query.eq("transaction_type", filters.type);
  if (filters.contractId) query = query.eq("contract_id", filters.contractId);
  if (filters.from) query = query.gte("created_at", `${filters.from}T00:00:00.000Z`);
  if (filters.to) query = query.lte("created_at", `${filters.to}T23:59:59.999Z`);
  const { data, error, count } = await query;
  if (error) throw error;
  return { rows: data || [], count: Number(count || 0) };
}

// This week / last week are summed from their own small query, so they stay
// right on every page of the list (the list itself is paged, newest first).
async function loadRecentTimesheetMinutes(supabase, userId, contractId) {
  let query = supabase
    .from("work_diary_entries")
    .select("work_date,minutes,status")
    .eq("freelancer_user_id", userId)
    .gte("work_date", lastWeekStart());
  if (contractId) query = query.eq("contract_id", contractId);
  const { data, error } = await query.limit(2000);
  if (error) throw error;
  return data || [];
}

// The CSV holds every entry for the chosen contract (or all of them), not just the page on screen.
async function loadAllTimesheetEntries(supabase, userId, contractId) {
  let query = supabase
    .from("work_diary_entries")
    .select(ENTRY_FIELDS)
    .eq("freelancer_user_id", userId);
  if (contractId) query = query.eq("contract_id", contractId);
  const { data, error } = await query
    .order("work_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(0, 4999);
  if (error) throw error;
  return data || [];
}

// The fee as the terms state it: 10% of each released milestone, at least US$1.
export const FEE_EXPLAINER = "GoWorkora keeps 10% of each milestone when the client releases it (at least $1.00). The rest is paid to you. Nothing is charged while money waits in escrow.";

// Payout account state for a freelancer, from their stripe_connected_accounts row (null when not connected).
export function payoutAccountState(account) {
  if (!account) return { key: "none", label: "Not set up", detail: "Set up payouts so released milestone payments can reach your bank.", action: "Set up payouts" };
  const ready = Boolean(account.payouts_enabled && (account.transfers_capability ? account.transfers_capability === "active" : true));
  if (ready) return { key: "ready", label: "Ready for payouts", detail: "Released payments are sent to your bank on Stripe’s usual schedule.", action: "Open payout settings" };
  if (account.details_submitted) return { key: "review", label: "Being checked by Stripe", detail: "Stripe is checking your details. Payouts start as soon as that’s done.", action: "Open payout settings" };
  return { key: "unfinished", label: "Setup not finished", detail: "Finish your payout setup with Stripe so released payments can reach you.", action: "Finish payout setup" };
}

function summaryCards(rows) {
  if (!rows.length) {
    return `<section class="pages-account-panel freelancer-empty-state">
      <span>Financial reports</span>
      <h2>No financial activity yet</h2>
      <p>Your earnings, fees and payment records appear here once a client funds and releases your first milestone.</p>
      <a href="/find-work" data-account-route="/find-work">Find opportunities →</a>
    </section>`;
  }
  return `<section class="freelancer-money-grid">
    ${rows.map((row) => `<article>
      <span>${escapeHtml(row.currency)}</span>
      <strong>${escapeHtml(formatMoney(row.released_minor, row.currency))}</strong>
      <p>Released to you</p>
      <dl>
        <div><dt>On the way</dt><dd>${escapeHtml(formatMoney(row.pending_minor, row.currency))}</dd></div>
        <div><dt>GoWorkora fees (10%)</dt><dd>${escapeHtml(formatMoney(row.fee_minor, row.currency))}</dd></div>
        <div><dt>Transactions</dt><dd>${Number(row.transaction_count || 0).toLocaleString()}</dd></div>
      </dl>
    </article>`).join("")}
  </section>
  <p class="freelancer-fee-note">${escapeHtml(FEE_EXPLAINER)}</p>`;
}

async function reportsOverview(context) {
  renderShell(context, "Know where your work and earnings stand.", "Freelancer reports", `
    ${reportNavigation(context.path)}
    <div class="pages-account-status" role="status">Loading your earnings…</div>
  `);
  try {
    const [summary, contracts, diaryResult, payoutResult] = await Promise.all([
      loadFinancialSummary(context.supabase),
      loadContracts(context.supabase, context.user.id),
      context.supabase
        .from("work_diary_entries")
        .select("minutes", { count: "exact" })
        .eq("freelancer_user_id", context.user.id)
        .gte("work_date", new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)),
      context.supabase
        .from("stripe_connected_accounts")
        .select("payouts_enabled,details_submitted,transfers_capability")
        .eq("user_id", context.user.id)
        .maybeSingle(),
    ]);
    const payout = payoutResult?.error ? null : payoutAccountState(payoutResult?.data || null);
    const weeklyMinutes = (diaryResult.data || []).reduce((total, entry) => total + Number(entry.minutes || 0), 0);
    renderShell(context, "Know where your work and earnings stand.", "Freelancer reports", `
      ${reportNavigation(context.path)}
      ${payout && payout.key !== "ready" ? `<section class="freelancer-payout-callout" role="note"><div><strong>${escapeHtml(payout.key === "review" ? "Your payout account is being checked" : "Set up payouts to get paid")}</strong><p>${escapeHtml(payout.detail)} Released payments wait safely in escrow until then.</p></div><a href="/app/settings/payouts" data-account-route="/app/settings/payouts">${escapeHtml(payout.action)} →</a></section>` : ""}
      ${summaryCards(summary)}
      <section class="pages-account-panel freelancer-report-overview">
        <div>
          <span>Work activity</span>
          <h2>${escapeHtml(formatWorkDuration(weeklyMinutes))} recorded in the last 7 days</h2>
          <p>Log time against hourly contracts so you and your client share the same record of the work.</p>
          <a href="/app/timesheet" data-account-route="/app/timesheet">Open timesheet →</a>
        </div>
        <div>
          <span>Contracts</span>
          <h2>${contracts.filter((contract) => contract.status === "active").length} active</h2>
          <p>Agreed terms, milestones, deliverables and messages for each engagement.</p>
          <a href="/app/contracts" data-account-route="/app/contracts">Open contracts →</a>
        </div>
      </section>
      <section class="pages-account-grid freelancer-report-links">
        <a href="/app/reports/transactions" data-account-route="/app/reports/transactions"><strong>Transaction history</strong><span>Every funding, release and refund, filterable by contract and date.</span><small>Review transactions →</small></a>
        <a href="/app/reports/invoices" data-account-route="/app/reports/invoices"><strong>Receipts & statements</strong><span>Download a statement for each payment released to you.</span><small>Open documents →</small></a>
        <a href="/app/settings/payouts" data-account-route="/app/settings/payouts" class="freelancer-payout-link${payout && payout.key !== "ready" ? " needs-action" : ""}"><strong>Payout account</strong>${payout ? `<em class="freelancer-payout-state ${payout.key}">${escapeHtml(payout.label)}</em><span>${escapeHtml(payout.detail)}</span><small>${escapeHtml(payout.action)} →</small>` : "<span>Check that released payments can reach your bank.</span><small>Open payout settings →</small>"}</a>
      </section>
    `);
    if (diaryResult.error) {
      setStatus(context.root, safeMessage(diaryResult.error, "Timesheet totals are temporarily unavailable."), "error");
    }
  } catch (error) {
    renderShell(context, "Know where your work and earnings stand.", "Freelancer reports", `
      ${reportNavigation(context.path)}
      <section class="pages-account-panel freelancer-empty-state"><h2>Reports unavailable</h2><p>${escapeHtml(safeMessage(error, "Financial reports could not be loaded."))}</p><a href="/app/contracts" data-account-route="/app/contracts">Open contracts →</a></section>
    `);
  }
}

function transactionFilters(search, contracts) {
  const params = new URLSearchParams(search || "");
  return `<form id="freelancer-transaction-filter" class="pages-account-panel freelancer-filter-bar">
    <label>Type<select name="type"><option value="">All types</option>${["funding", "release", "refund", "fee", "adjustment"].map((value) => `<option value="${value}" ${params.get("type") === value ? "selected" : ""}>${escapeHtml(transactionLabel(value))}</option>`).join("")}</select></label>
    <label>Contract<select name="contract"><option value="">All contracts</option>${contracts.map((contract) => `<option value="${contract.id}" ${params.get("contract") === contract.id ? "selected" : ""}>${escapeHtml(contract.title)}</option>`).join("")}</select></label>
    <label>From<input type="date" name="from" value="${escapeHtml(params.get("from") || "")}"></label>
    <label>To<input type="date" name="to" value="${escapeHtml(params.get("to") || "")}"></label>
    <button class="pages-account-button" type="submit">Apply filters</button>
  </form>`;
}

async function transactionsPage(context) {
  renderShell(context, "Transaction history", "Freelancer reports", `${reportNavigation(context.path)}<div class="pages-account-status" role="status">Loading transaction history…</div>`);
  try {
    const params = new URLSearchParams(context.search || "");
    const page = Math.max(0, Number(params.get("page") || 1) - 1);
    const contracts = await loadContracts(context.supabase, context.user.id);
    const filters = {
      type: params.get("type") || "",
      contractId: params.get("contract") || "",
      from: params.get("from") || "",
      to: params.get("to") || "",
    };
    const { rows, count } = await loadTransactions(context.supabase, context.user.id, page, filters);
    const contractMap = new Map(contracts.map((contract) => [contract.id, contract.title]));
    const pages = Math.max(1, Math.ceil(count / TRANSACTION_PAGE_SIZE));
    renderShell(context, "Transaction history", "Freelancer reports", `
      ${reportNavigation(context.path)}
      ${transactionFilters(context.search, contracts)}
      <section class="pages-account-panel">
        <div class="freelancer-section-heading"><div><span>Payment history</span><h2>${count.toLocaleString()} transaction${count === 1 ? "" : "s"}</h2></div><button id="download-transactions" type="button" ${rows.length ? "" : "disabled"}>Download this page (CSV)</button></div>
        ${rows.length ? `<div class="freelancer-transaction-list">
          ${rows.map((item) => `<article>
            <div><strong>${escapeHtml(transactionLabel(item.transaction_type))}</strong><span>${escapeHtml(contractMap.get(item.contract_id) || "Contract unavailable")}</span><small>${escapeHtml(formatDate(item.processed_at || item.created_at))}</small></div>
            <div><span class="freelancer-status ${escapeHtml(item.status)}">${escapeHtml(humanStatus(item.status))}</span><strong>${escapeHtml(formatMoney(item.transaction_type === "release" ? item.net_amount_minor : item.amount_minor, item.currency))}</strong><small>${escapeHtml(item.currency)} · ${item.transaction_type === "release" ? "received after fees" : item.transaction_type === "funding" ? "held in escrow" : "amount"}</small></div>
          </article>`).join("")}
        </div>` : '<div class="freelancer-empty-state"><h3>No matching transactions</h3><p>Try a wider date range or clear the filters.</p></div>'}
        <div class="freelancer-pagination"><span>Page ${Math.min(page + 1, pages)} of ${pages}</span><div>${page > 0 ? `<a href="/app/reports/transactions?${new URLSearchParams({ ...Object.fromEntries(params), page: String(page) })}" data-account-route="/app/reports/transactions?${new URLSearchParams({ ...Object.fromEntries(params), page: String(page) })}">Previous</a>` : ""}${page + 1 < pages ? `<a href="/app/reports/transactions?${new URLSearchParams({ ...Object.fromEntries(params), page: String(page + 2) })}" data-account-route="/app/reports/transactions?${new URLSearchParams({ ...Object.fromEntries(params), page: String(page + 2) })}">Next</a>` : ""}</div></div>
      </section>
    `);
    context.root.querySelector("#freelancer-transaction-filter")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const next = new URLSearchParams();
      for (const key of ["type", "contract", "from", "to"]) {
        const value = String(form.get(key) || "");
        if (value) next.set(key, value);
      }
      context.onNavigate(`/app/reports/transactions${next.size ? `?${next}` : ""}`);
    });
    context.root.querySelector("#download-transactions")?.addEventListener("click", () => {
      downloadFile(buildTransactionCsv(rows, contracts), "text/csv;charset=utf-8", `goworkora-transactions-page-${page + 1}.csv`);
    });
  } catch (error) {
    setStatus(context.root, safeMessage(error, "Transaction history could not be loaded."), "error");
  }
}

function transactionStatement(transaction, contract) {
  const reference = transaction.provider_reference || transaction.id;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>GoWorkora transaction statement</title><style>body{font:16px/1.55 Arial,sans-serif;color:#111318;max-width:760px;margin:48px auto;padding:0 24px}header{border-bottom:4px solid #ffb000;padding-bottom:24px}h1{font-size:34px}dl{display:grid;grid-template-columns:1fr 1fr;border:1px solid #d9dde5;border-radius:12px;padding:20px;gap:18px}dt{color:#6b7280}dd{font-weight:700;margin:4px 0 0}.notice{background:#f7f8fa;border:1px solid #d9dde5;padding:16px;border-radius:10px;margin-top:28px}</style><body><header><strong>GoWorkora</strong><h1>Transaction statement</h1></header><dl><div><dt>Reference</dt><dd>${escapeHtml(reference)}</dd></div><div><dt>Date</dt><dd>${escapeHtml(new Date(transaction.processed_at || transaction.created_at).toLocaleString())}</dd></div><div><dt>Contract</dt><dd>${escapeHtml(contract?.title || "Contract unavailable")}</dd></div><div><dt>Transaction type</dt><dd>${escapeHtml(transactionLabel(transaction.transaction_type))}</dd></div><div><dt>Gross amount</dt><dd>${escapeHtml(formatMoney(transaction.amount_minor, transaction.currency))}</dd></div><div><dt>Platform fee</dt><dd>${escapeHtml(formatMoney(transaction.platform_fee_minor, transaction.currency))}</dd></div><div><dt>Net amount</dt><dd>${escapeHtml(formatMoney(transaction.net_amount_minor, transaction.currency))}</dd></div><div><dt>Status</dt><dd>${escapeHtml(humanStatus(transaction.status))}</dd></div></dl><p class="notice">This document reflects a GoWorkora transaction record. It is not represented as a tax invoice unless the issuer and jurisdiction-specific requirements are separately confirmed.</p></body></html>`;
}

async function invoicesPage(context) {
  renderShell(context, "Receipts and transaction statements", "Freelancer reports", `${reportNavigation(context.path)}<div class="pages-account-status" role="status">Loading your statements…</div>`);
  try {
    const contracts = await loadContracts(context.supabase, context.user.id);
    const { rows } = await loadTransactions(context.supabase, context.user.id, 0, { type: "release" });
    const eligible = rows.filter((transaction) => transaction.status === "succeeded");
    const contractMap = new Map(contracts.map((contract) => [contract.id, contract]));
    renderShell(context, "Receipts and transaction statements", "Freelancer reports", `
      ${reportNavigation(context.path)}
      <section class="pages-account-panel">
        <div class="freelancer-section-heading"><div><span>Released payments</span><h2>Download statements</h2></div></div>
        <p>Download a statement for each payment released to you. Statements never include anyone’s contact, card or bank details.</p>
        ${eligible.length ? `<div class="freelancer-document-list">${eligible.map((transaction) => `<article>
          <div><strong>${escapeHtml(contractMap.get(transaction.contract_id)?.title || "GoWorkora contract")}</strong><span>${escapeHtml(formatDate(transaction.processed_at || transaction.created_at))}</span><small>Reference ${escapeHtml((transaction.provider_reference || transaction.id).slice(0, 24))}</small></div>
          <div><strong>${escapeHtml(formatMoney(transaction.net_amount_minor, transaction.currency))}</strong><button type="button" data-statement="${transaction.id}">Download statement</button></div>
        </article>`).join("")}</div>` : '<div class="freelancer-empty-state"><h3>No statements available</h3><p>A statement becomes available as soon as a client releases a milestone payment to you.</p></div>'}
      </section>
    `);
    context.root.querySelectorAll("[data-statement]").forEach((button) => {
      button.addEventListener("click", () => {
        const transaction = eligible.find((item) => item.id === button.dataset.statement);
        if (!transaction) return;
        downloadFile(
          transactionStatement(transaction, contractMap.get(transaction.contract_id)),
          "text/html;charset=utf-8",
          `goworkora-transaction-${transaction.id.slice(0, 12)}.html`,
        );
      });
    });
  } catch (error) {
    setStatus(context.root, safeMessage(error, "Downloadable transaction records could not be loaded."), "error");
  }
}

async function loadTimesheetEntries(supabase, userId, page, contractId) {
  const from = page * WORK_DIARY_PAGE_SIZE;
  let query = supabase
    .from("work_diary_entries")
    .select(ENTRY_FIELDS, { count: "exact" })
    .eq("freelancer_user_id", userId);
  if (contractId) query = query.eq("contract_id", contractId);
  const { data, error, count } = await query
    .order("work_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, from + WORK_DIARY_PAGE_SIZE - 1);
  // A page past the end (an old link after entries were deleted) is an empty page, not an error.
  if (error?.code === "PGRST103") return { rows: [], count: 0 };
  if (error) throw error;
  return { rows: data || [], count: Number(count || 0) };
}

// The Timesheet report: every hourly contract's time in one place, editable
// where the contract is active and the client has not locked manual time.
async function timesheetPage(context) {
  renderShell(context, "Timesheet", "Freelancer reports", `${reportNavigation(context.path)}<div class="pages-account-status" role="status">Loading your timesheet…</div>`);
  try {
    const params = new URLSearchParams(context.search || "");
    const page = Math.max(0, Number(params.get("page") || 1) - 1);
    const contracts = await loadContracts(context.supabase, context.user.id);
    const hourly = contracts.filter((contract) => contract.contract_type === "hourly");
    const contractId = hourly.some((contract) => contract.id === params.get("contract")) ? params.get("contract") : "";
    const [entries, recent, summaryResponse, settingsResponse] = await Promise.all([
      loadTimesheetEntries(context.supabase, context.user.id, page, contractId),
      loadRecentTimesheetMinutes(context.supabase, context.user.id, contractId),
      context.supabase.rpc("freelancer_work_diary_summary"),
      hourly.length ? context.supabase.from("contract_timesheet_settings").select("contract_id,edits_locked").in("contract_id", hourly.map((contract) => contract.id)) : Promise.resolve({ data: [] }),
    ]);
    const locked = new Set((settingsResponse.data || []).filter((row) => row.edits_locked).map((row) => row.contract_id));
    const contractMap = new Map(contracts.map((contract) => [contract.id, contract]));
    const titles = new Map(contracts.map((contract) => [contract.id, contract.title]));
    const open = hourly.filter((contract) => contract.status === "active" && !locked.has(contract.id));
    const totals = timesheetTotals(recent);
    const month = summaryResponse.data?.[0]?.month_minutes;
    const pages = Math.max(1, Math.ceil(entries.count / WORK_DIARY_PAGE_SIZE));
    const link = (nextPage) => { const next = new URLSearchParams(); if (contractId) next.set("contract", contractId); if (nextPage > 1) next.set("page", String(nextPage)); const query = next.toString(); return `/app/timesheet${query ? `?${query}` : ""}`; };
    const canEdit = (entry) => entry.status === "recorded" && contractMap.get(entry.contract_id)?.status === "active" && !locked.has(entry.contract_id);
    const list = timesheetEntriesMarkup(entries.rows, { canEdit, contractTitles: contractId ? null : titles });
    renderShell(context, "Timesheet", "Freelancer reports", `
      ${reportNavigation(context.path)}
      <section class="freelancer-diary-summary" aria-label="Timesheet summary">
        <article><span>This week</span><strong>${escapeHtml(formatDuration(totals.thisWeekMinutes))}</strong><small>Monday to today</small></article>
        <article><span>Last week</span><strong>${escapeHtml(formatDuration(totals.lastWeekMinutes))}</strong><small>Monday to Sunday</small></article>
        <article><span>This month</span><strong>${month == null ? "—" : escapeHtml(formatDuration(month))}</strong><small>All hourly contracts</small></article>
      </section>
      <section class="ts ts-page">
        <form id="timesheet-add" class="cw-card ts-add" data-no-discard novalidate>
          <span>Add time</span>
          ${open.length ? "" : `<p class="ts-mode-note">${hourly.length ? "You can’t add time right now: your hourly contracts are not active, or the client has locked manual time. <a href=\"/app/contracts\" data-account-route=\"/app/contracts\">Check your contracts →</a>" : "You have no hourly contracts yet. Once a client hires you on an hourly contract, you record your hours here. <a href=\"/find-work\" data-account-route=\"/find-work\">Find hourly work →</a>"}</p>`}
          <div class="ts-add-grid ts-add-grid--contract">
            <label class="wide"><span>Hourly contract</span><select name="contractId" required ${open.length ? "" : "disabled"}><option value="">Choose a contract</option>${open.map((contract) => `<option value="${contract.id}" ${contract.id === contractId ? "selected" : ""}>${escapeHtml(contract.title)} · ${escapeHtml(formatMoney(contract.hourly_rate_minor, contract.currency))}/hr</option>`).join("")}</select></label>
            <label><span>Date</span><input type="date" name="workDate" max="${localDateValue()}" value="${localDateValue()}" required ${open.length ? "" : "disabled"}></label>
            <label><span>Hours</span><input type="number" name="hours" min="0.25" max="24" step="0.25" inputmode="decimal" placeholder="e.g. 2.5" required ${open.length ? "" : "disabled"}></label>
            <label class="wide"><span>What you worked on</span><textarea name="memo" rows="2" maxlength="2000" placeholder="Describe the work so the client can follow along." required ${open.length ? "" : "disabled"}></textarea></label>
          </div>
          <div class="form-actions-row"><button type="reset" class="cw-button" ${open.length ? "" : "disabled"}>Clear</button><button type="submit" class="cw-button primary" ${open.length ? "" : "disabled"}>Add time</button></div>
        </form>
        <section class="cw-card ts-list">
          <div class="ts-list-head"><span>Recorded time</span><div class="ts-list-tools"><label class="sr-only" for="timesheet-contract">Contract</label><select id="timesheet-contract"><option value="">All hourly contracts</option>${hourly.map((contract) => `<option value="${contract.id}" ${contract.id === contractId ? "selected" : ""}>${escapeHtml(contract.title)}</option>`).join("")}</select><button type="button" class="cw-button" id="download-timesheet" ${entries.rows.length ? "" : "disabled"}>Download CSV</button></div></div>
          ${locked.size ? `<p class="ts-locked">The client has locked manual time on ${locked.size === 1 ? "one of your contracts" : `${locked.size} of your contracts`}. Those entries can’t be changed here.</p>` : ""}
          ${list || `<div class="freelancer-empty-state"><h3>No time recorded${contractId ? " on this contract" : ""}</h3><p>${open.length ? "Add time above, or open the contract’s Timesheet tab." : "Hours you record on hourly contracts will appear here, grouped by week."}</p></div>`}
          ${pages > 1 ? `<div class="freelancer-pagination"><span>Page ${Math.min(page + 1, pages)} of ${pages}</span><div>${page > 0 ? `<a href="${link(page)}" data-account-route="${link(page)}">Previous</a>` : ""}${page + 1 < pages ? `<a href="${link(page + 2)}" data-account-route="${link(page + 2)}">Next</a>` : ""}</div></div>` : ""}
        </section>
      </section>
    `);
    const reload = async (message) => { await timesheetPage(context); if (message) setStatus(context.root, message, "success"); };
    const showError = (message) => setStatus(context.root, message, "error");
    context.root.querySelector("#timesheet-contract")?.addEventListener("change", (event) => {
      const next = event.currentTarget.value ? `/app/timesheet?contract=${encodeURIComponent(event.currentTarget.value)}` : "/app/timesheet";
      if (context.onNavigate) context.onNavigate(next);
      else location.href = next;
    });
    const addForm = context.root.querySelector("#timesheet-add");
    addForm?.addEventListener("input", (event) => { if (event.target.getAttribute?.("aria-invalid") === "true") clearFormErrors(addForm, event.target); });
    addForm?.addEventListener("change", (event) => { if (event.target.getAttribute?.("aria-invalid") === "true") clearFormErrors(addForm, event.target); });
    addForm?.addEventListener("reset", () => clearFormErrors(addForm));
    context.root.querySelector("#timesheet-add")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const formNode = event.currentTarget;
      const values = { contractId: String(form.get("contractId") || ""), workDate: String(form.get("workDate") || ""), hours: String(form.get("hours") || ""), memo: String(form.get("memo") || "") };
      const errors = { ...(values.contractId ? {} : { contractId: "Choose the hourly contract this time belongs to." }), ...validateTimesheetEntry(values) };
      if (showFormErrors(formNode, errors)) return;
      const button = formNode.querySelector("button[type=submit]");
      button.disabled = true;
      button.textContent = "Adding…";
      const { error } = await context.supabase.from("work_diary_entries").insert({
        contract_id: values.contractId,
        freelancer_user_id: context.user.id,
        work_date: values.workDate,
        minutes: Math.round(Number(values.hours) * 60),
        memo: values.memo.trim(),
      });
      if (error) { button.disabled = false; button.textContent = "Add time"; return showError(timesheetError(error)); }
      await reload(`${formatDuration(Math.round(Number(values.hours) * 60))} added to your timesheet.`);
    });
    const listRoot = context.root.querySelector(".ts-list");
    if (listRoot) bindTimesheetEntries(listRoot, { supabase: context.supabase, entries: entries.rows, onChanged: reload, showError });
    context.root.querySelector("#download-timesheet")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const rows = await loadAllTimesheetEntries(context.supabase, context.user.id, contractId);
        downloadFile(timesheetCsv(rows, titles), "text/csv;charset=utf-8", timesheetFileName(contractId ? titles.get(contractId) : "all-contracts"));
      } catch (error) {
        showError(safeMessage(error, "The timesheet could not be downloaded. Try again."));
      } finally {
        button.disabled = false;
      }
    });
  } catch (error) {
    renderShell(context, "Timesheet", "Freelancer reports", `
      ${reportNavigation(context.path)}
      <section class="pages-account-panel freelancer-empty-state"><h2>Timesheet unavailable</h2><p>${escapeHtml(safeMessage(error, "Your timesheet could not be loaded."))}</p><a href="/app/contracts" data-account-route="/app/contracts">Open contracts →</a></section>
    `);
  }
}

export async function renderFreelancerWorkspacePage(context) {
  if (context.role !== "freelancer") return false;
  if (context.path === "/app/reports") return reportsOverview(context);
  if (context.path === "/app/reports/transactions") return transactionsPage(context);
  if (context.path === "/app/reports/invoices") return invoicesPage(context);
  if (context.path === "/app/timesheet") return timesheetPage(context);
  return false;
}
