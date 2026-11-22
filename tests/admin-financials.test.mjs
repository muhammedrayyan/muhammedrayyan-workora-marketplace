import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  chartGeometry,
  csvForTab,
  defaultGranularity,
  financeQuery,
  formatMinor,
  formatPercent,
  monthlyGrowth,
  otherActiveCurrencies,
  parseFinanceParams,
  parseMoneyToMinor,
  percentChange,
  presetRange,
  previousRange,
  projectionMethod,
  projectionTotals,
  safeFinanceError,
  toCsv,
  validateExpenseForm,
} from "../public/goworkora/features/admin-finance/workflow.js";
import {
  ADMIN_SENSITIVE_SECTIONS,
  canOpenAdminSection,
  parseAdminControlRoute,
  permittedAdminSections,
} from "../public/goworkora/features/admin-control/workflow.js";
import { ROUTES } from "../public/goworkora/site-routes.js";

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
const today = new Date("2026-11-22T15:30:00Z");

test("date presets produce inclusive UTC ranges", () => {
  assert.deepEqual(presetRange("this_month", today), { from: "2026-11-01", to: "2026-11-22" });
  assert.deepEqual(presetRange("last_month", today), { from: "2026-10-01", to: "2026-10-31" });
  assert.deepEqual(presetRange("quarter", today), { from: "2026-10-01", to: "2026-11-22" });
  assert.deepEqual(presetRange("ytd", today), { from: "2026-01-01", to: "2026-11-22" });
  assert.deepEqual(presetRange("last_12_months", today), { from: "2025-12-01", to: "2026-11-22" });
  assert.deepEqual(presetRange("last_month", new Date("2026-01-15T00:00:00Z")), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(previousRange("2026-11-01", "2026-11-30"), { from: "2026-10-02", to: "2026-10-31" });
  assert.equal(defaultGranularity("2026-11-01", "2026-11-30"), "day");
  assert.equal(defaultGranularity("2026-08-01", "2026-11-22"), "week");
  assert.equal(defaultGranularity("2025-12-01", "2026-11-22"), "month");
});

test("view state is parsed defensively and round-trips through the URL", () => {
  const defaults = parseFinanceParams({}, today);
  assert.equal(defaults.tab, "income");
  assert.equal(defaults.includeDemo, false, "demo accounts are excluded by default");
  assert.equal(defaults.compare, true);
  assert.equal(defaults.currency, "USD");

  const custom = parseFinanceParams({ tab: "expenses", range: "custom", from: "2026-02-01", to: "2026-02-28", currency: "aud", demo: "include", compare: "off" }, today);
  assert.deepEqual([custom.tab, custom.from, custom.to, custom.currency, custom.includeDemo, custom.compare], ["expenses", "2026-02-01", "2026-02-28", "AUD", true, false]);
  assert.deepEqual(parseFinanceParams(financeQuery(custom), today), custom);

  const invalid = parseFinanceParams({ tab: "drop table", range: "custom", from: "2026-02-30", to: "x", sort: "1;--", horizon: "999", months: "99", page: "-4" }, today);
  assert.equal(invalid.tab, "income");
  assert.equal(invalid.range, "this_month");
  assert.equal(invalid.sort, "income");
  assert.equal(invalid.horizon, 90);
  assert.equal(invalid.months, 24);
  assert.equal(invalid.page, 1);
});

test("money is formatted per currency and never converted", () => {
  assert.equal(formatMinor(123456, "USD"), "$1,234.56");
  assert.equal(formatMinor(-500, "USD"), "-$5.00");
  assert.equal(formatMinor(99, "AUD"), "A$0.99");
  assert.equal(formatMinor(null, "USD"), "—");
  assert.equal(parseMoneyToMinor("1,234.5"), 123450);
  assert.equal(parseMoneyToMinor("0.1"), 10);
  assert.equal(parseMoneyToMinor("19.999"), null);
  assert.equal(parseMoneyToMinor("-3"), null);
  assert.deepEqual(otherActiveCurrencies([{ currency: "USD" }, { currency: "AUD" }, { currency: "AUD" }], "USD"), ["AUD"]);
});

test("growth and change handle empty prior periods honestly", () => {
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(50, 0), null);
  assert.equal(percentChange(-50, -100), 50);
  assert.equal(formatPercent(12.345), "+12.3%");
  assert.equal(formatPercent(null), "—");
  const rows = monthlyGrowth([
    { month: "2026-02-01", currency: "USD", net_income_minor: 300, expenses_minor: 100 },
    { month: "2026-01-01", currency: "USD", net_income_minor: 200, expenses_minor: 50 },
    { month: "2026-01-01", currency: "AUD", net_income_minor: 999, expenses_minor: 0 },
  ], "USD");
  assert.deepEqual(rows.map((row) => [row.month, row.profit_minor, row.growth_percent]), [["2026-01-01", 150, null], ["2026-02-01", 200, 50]]);
});

test("projection totals subtract recurring expenses and explain each method", () => {
  const payload = {
    horizon_days: 90,
    fee_basis_points: 1000,
    minimum_fee_minor: 100,
    lines: [
      { key: "milestones", currency: "USD", low_minor: 1000, expected_minor: 3000, high_minor: 5000, inputs: { open_milestones: 4, open_value_minor: 50000, contracts: 2, escrowed_milestones: 1, due_in_window: 3 } },
      { key: "gosparks", currency: "USD", low_minor: 75, expected_minor: 100, high_minor: 125, inputs: { trailing_90_day_sales_minor: 100, buyers: 2, active_freelancers: 4, per_freelancer_daily_minor: 0.2778 } },
      { key: "milestones", currency: "AUD", low_minor: 1, expected_minor: 1, high_minor: 1, inputs: {} },
    ],
    recurring_expenses: [{ currency: "USD", amount_minor: 1500 }],
  };
  assert.deepEqual(projectionTotals(payload, "USD"), { low: 1075, expected: 3100, high: 5125, expenses: 1500, profitLow: -425, profitExpected: 1600, profitHigh: 3625 });
  const milestoneMethod = projectionMethod(payload.lines[0], payload);
  assert.match(milestoneMethod, /4 unreleased milestone\(s\) worth \$500\.00/);
  assert.match(milestoneMethod, /10% platform fee \(minimum \$1\.00 each\)/);
  assert.match(projectionMethod(payload.lines[1], payload), /× 4 freelancers × 90 days/);
});

test("expense form validation mirrors the database rules", () => {
  const valid = validateExpenseForm({ expense_date: "2026-11-05", category: "hosting", vendor: " Supabase ", amount: "25.00", currency: "usd", is_recurring: true, recurring_end_date: "2027-06-30" });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value, {
    p_expense_date: "2026-11-05", p_category: "hosting", p_vendor: "Supabase", p_description: "",
    p_amount_minor: 2500, p_currency: "USD", p_is_recurring: true, p_recurring_end_date: "2027-06-30", p_attachment_reference: null,
  });
  assert.match(validateExpenseForm({ expense_date: "2026-11-05", category: "hosting", vendor: "x", amount: "0", currency: "USD" }).error, /greater than zero/);
  assert.match(validateExpenseForm({ expense_date: "2026-11-05", category: "yacht", vendor: "x", amount: "1", currency: "USD" }).error, /category/);
  assert.match(validateExpenseForm({ expense_date: "2026-11-05", category: "other", vendor: "x", amount: "1", currency: "USD", recurring_end_date: "2027-01-01" }).error, /Only recurring/);
  assert.match(validateExpenseForm({ expense_date: "2026-11-05", category: "other", vendor: "x", amount: "1", currency: "USD", is_recurring: "on", recurring_end_date: "2026-01-01" }).error, /on or after/);
});

test("CSV export escapes values and neutralises spreadsheet formulas", () => {
  const csv = toCsv([{ a: '=HYPERLINK("x")', b: "Acme, Inc.", c: -12.5 }], [["a", "A"], ["b", "B"], ["c", "C"]]);
  assert.equal(csv, 'A,B,C\r\n"\'=HYPERLINK(""x"")","Acme, Inc.",-12.5\r\n');
  const income = csvForTab("income", { series: [{ bucket: "2026-11-01", currency: "USD", payment_fees_minor: 95500, gospark_sales_minor: 0, other_minor: 0, net_income_minor: 95500, gmv_minor: 1350000 }] }, { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(income.filename, "goworkora-income_2026-11-01_2026-11-30.csv");
  assert.match(income.csv, /2026-11-01,USD,955\.00,0\.00,0\.00,955\.00,13500\.00/);
  const accounts = csvForTab("accounts", { currency: "USD", rows: [{ account_type: "company", name: "Atlas", email: "a@x.test", is_demo: true, gmv_minor: 100, income_minor: 10, refunds_minor: 0, active_contracts: 1, last_payment_at: null }] }, {});
  assert.match(accounts.csv, /company,Atlas,a@x\.test,yes,USD,1\.00,0\.10,0\.00,1,/);
});

test("chart geometry scales bars into the box with a nice axis maximum", () => {
  const chart = chartGeometry([0, 50, 100], { width: 300, height: 100, gap: 0 });
  assert.equal(chart.max, 100);
  assert.deepEqual(chart.bars.map((bar) => [bar.x, Math.round(bar.y), Math.round(bar.height)]), [[0, 100, 0], [100, 50, 50], [200, 0, 100]]);
  assert.equal(chartGeometry([0, 0]).max, 0);
  assert.equal(chartGeometry([4300]).max, 5000);
});

test("errors shown to administrators never leak database internals", () => {
  assert.equal(safeFinanceError({ code: "42501", message: "Administrator permission is required" }), "Your administrator role does not permit that financial operation.");
  assert.match(safeFinanceError({ code: "42501", message: "Recent administrator MFA verification is required for finance expense change" }), /authenticator/);
  assert.equal(safeFinanceError({ code: "22023", message: "Choose a valid date range" }), "Choose a valid date range.");
  assert.equal(safeFinanceError({ code: "22023", message: 'column "x" of relation "y"' }), "GoWorkora could not load this financial report. Try again in a moment.");
});

test("Financials is a permission-scoped, MFA-gated Control Centre section", () => {
  assert.equal(canOpenAdminSection("financials", ["finance.read"]), true);
  assert.equal(canOpenAdminSection("financials", ["marketplace.read"]), false);
  assert.ok(ADMIN_SENSITIVE_SECTIONS.has("financials"));
  const finance = permittedAdminSections(["finance.read"]).filter((section) => section.group === "finance").map((section) => section.key);
  assert.deepEqual(finance.slice(0, 2), ["financials", "payments"]);
  const route = parseAdminControlRoute("#admin/financials/fdfdfd00-0000-4000-8000-000000000001?tab=members&type=company&demo=include");
  assert.equal(route.section, "financials");
  assert.equal(route.id, "fdfdfd00-0000-4000-8000-000000000001");
  assert.equal(route.params.tab, "members");
  assert.ok(ROUTES.some((item) => item.path === "/app/admin/financials"));
  assert.ok(ROUTES.some((item) => item.path === "/app/admin/financials/:accountId"));
});

test("the UI reads every figure through the guarded RPCs and stays CSP-safe", async () => {
  const [experience, css, index] = await Promise.all([
    source("../public/goworkora/features/admin-finance/experience.js"),
    source("../public/goworkora/styles/features/admin-finance.css"),
    source("../public/goworkora/index.html"),
  ]);
  for (const rpc of ["admin_finance_summary", "admin_finance_expenses", "admin_finance_projection", "admin_finance_monthly", "admin_finance_accounts", "admin_finance_account_detail", "admin_finance_export", "admin_finance_save_expense", "admin_finance_delete_expense"]) {
    assert.match(experience, new RegExp(`'${rpc}'`), rpc);
  }
  assert.doesNotMatch(experience, /\.from\(['"](payment_transactions|ledger_entries|finance_expenses)/, "no direct table reads");
  assert.doesNotMatch(experience, /\son[a-z]+=/i, "no inline event handlers");
  assert.doesNotMatch(experience, /style="/, "no inline style attributes");
  assert.match(experience, /onHighRisk\(async \(\) => \{\s*data\(await supabase\.rpc\('admin_finance_save_expense'/);
  assert.match(experience, /permissions\.includes\('finance\.export'\)/);
  assert.match(experience, /permissions\.includes\('finance\.adjust'\)/);
  assert.match(css, /overflow-x: auto/);
  assert.match(index, /styles\/features\/admin-finance\.css\?v=/);
});

test("the migrations keep finance reporting behind permission checks with an empty search path", async () => {
  const [expenses, reporting] = await Promise.all([
    source("../supabase/migrations/20261122110000_finance_expenses.sql"),
    source("../supabase/migrations/20261122110100_admin_financials_reporting.sql"),
  ]);
  assert.match(expenses, /alter table public\.finance_expenses force row level security/);
  assert.match(expenses, /require_admin_permission\('finance\.adjust', false\);\s*perform public\.require_recent_admin_verification/);
  assert.match(expenses, /append_admin_action\(\s*'finance\.expense_created'/);
  assert.match(expenses, /deleted_at = now\(\)/);
  const functions = [...reporting.matchAll(/create or replace function public\.(admin_finance_\w+)\([\s\S]*?\nas \$\$\n([\s\S]*?)\n\$\$;/g)];
  assert.equal(functions.length, 7);
  for (const [, name, body] of functions) {
    assert.match(body, /\nbegin\n  perform public\.require_admin_permission\('finance\.(read|export)', false\);/, `${name} checks permission first`);
  }
  assert.ok((reporting.match(/security definer\nset search_path = ''/g) || []).length >= 15);
  assert.match(reporting, /revoke all on function public\.finance_money_events\(timestamptz, timestamptz, boolean\) from public, anon, authenticated;/);
  assert.doesNotMatch(reporting, /insert into public\.(payment_transactions|profiles|companies)/, "no seed data in migrations");
});
