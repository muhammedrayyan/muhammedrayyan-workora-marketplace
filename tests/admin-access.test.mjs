import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  ADMIN_SECTIONS,
  adminLandingSection,
  adminSectionNeedsRecentMfa,
  canOpenAdminSection,
  parseAdminControlRoute,
  permittedAdminSections,
} from "../public/goworkora/features/admin-control/workflow.js";
import {
  ACCESS_SECTIONS,
  groupPermissionsByArea,
  normalizeRolePermissionSelection,
  renderAdminAccessSection,
  roleChangeSummary,
} from "../public/goworkora/features/admin-control/access.js";
import {
  formatCountdown,
  isPassiveViewAsWrite,
  normalizeViewAsState,
  validateViewAsReason,
  viewAsBarMarkup,
  viewAsDestination,
  viewAsInactiveReasonLabel,
  viewOnlyErrorKind,
} from "../public/goworkora/features/admin-view-as/workflow.js";

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
const esc = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const UUID = "cad957bb-09c4-42be-8499-132b38a9b508";

const CATALOG = {
  me: { user_id: UUID, role: "super_admin" },
  can_manage_roles: true,
  can_manage_team: true,
  permissions: [
    { permission_key: "overview.read", area: "Overview", label: "See the overview", description: "Counts", risk_level: "read", grantable: true, needs_audit: false },
    { permission_key: "users.read", area: "Users", label: "See users", description: "Directory", risk_level: "read", grantable: true, needs_audit: false },
    { permission_key: "users.restrict", area: "Users", label: "Restrict accounts", description: "Restrict", risk_level: "critical", grantable: true, needs_audit: true },
    { permission_key: "audit.write", area: "Audit", label: "Record audit entries", description: "Audit", risk_level: "sensitive", grantable: true, needs_audit: false },
    { permission_key: "payouts.read", area: "Payouts", label: "See payouts", description: "Later area", risk_level: "read", grantable: true, needs_audit: false },
    { permission_key: "legacy.full_access", area: "Platform internals", label: "Full legacy access", description: "Reserved", risk_level: "critical", grantable: false, needs_audit: true },
  ],
  roles: [
    { role_key: "super_admin", display_name: "Super Administrator", description: "", is_system: true, is_locked: true, member_count: 1, active_member_count: 1, permissions: ["overview.read", "users.read", "users.restrict", "audit.write", "payouts.read", "legacy.full_access"] },
    { role_key: "custom_support_lite", display_name: "Support Lite", description: "Help desk", is_system: false, is_locked: false, member_count: 2, active_member_count: 2, permissions: ["users.read"] },
  ],
};

test("Roles & access and View as user are permission-scoped Control Centre sections", () => {
  const roles = ADMIN_SECTIONS.find((section) => section.key === "roles");
  const viewAs = ADMIN_SECTIONS.find((section) => section.key === "view-as");
  assert.equal(roles.permission, "admin_team.read");
  assert.equal(viewAs.permission, "users.view_as");
  assert.equal(adminSectionNeedsRecentMfa("roles"), true);
  assert.equal(canOpenAdminSection("view-as", ["users.read"]), false);
  assert.deepEqual([...ACCESS_SECTIONS].sort(), ["admin-team", "roles", "view-as"]);
  // A custom role only sees what it was given and lands on its first section.
  const lite = ["users.read", "support.read", "audit.read"];
  assert.deepEqual(permittedAdminSections(lite).map((item) => item.key), ["users", "clients", "freelancers", "account-requests", "support", "enquiries", "audit"]);
  assert.equal(adminLandingSection(lite), "users");
  assert.equal(adminLandingSection(["overview.read", "users.read"]), "overview");
  assert.equal(adminLandingSection([]), null);
});

test("the view-as route keeps role, state and query", () => {
  const route = parseAdminControlRoute("#admin/view-as?role=client&state=inactive&q=clara&page=2");
  assert.equal(route.section, "view-as");
  assert.equal(route.role, "client");
  assert.equal(route.state, "inactive");
  assert.equal(route.query, "clara");
  assert.equal(route.page, 2);
  assert.equal(parseAdminControlRoute("#admin/view-as?state=bogus").state, null);
});

test("permissions group by feature area and later areas follow the known ones", () => {
  const groups = groupPermissionsByArea(CATALOG.permissions).map((group) => group.area);
  assert.deepEqual(groups, ["Overview", "Users", "Audit", "Platform internals", "Payouts"]);
});

test("the matrix mirrors server normalisation: audit.write is added, reserved permissions dropped", () => {
  assert.deepEqual(normalizeRolePermissionSelection(["users.read"], CATALOG.permissions), ["users.read"]);
  assert.deepEqual(normalizeRolePermissionSelection(["users.restrict", "legacy.full_access", "made.up"], CATALOG.permissions), ["audit.write", "users.restrict"]);
  assert.deepEqual(roleChangeSummary(["a", "b"], ["b", "c"]), { added: ["c"], removed: ["a"] });
});

test("the Super Administrator is shown locked and custom roles are editable", () => {
  const locked = renderAdminAccessSection({ section: "roles", selected: "super_admin", query: "", page: 1 }, { catalog: CATALOG }, esc);
  assert.match(locked, /Locked/);
  assert.match(locked, /cannot be edited/);
  assert.doesNotMatch(locked, /<input type="checkbox" role="switch" name="permission" value="[^"]+" checked\s*>/);
  assert.doesNotMatch(locked, /Save permissions/);

  const custom = renderAdminAccessSection({ section: "roles", selected: "custom_support_lite", query: "", page: 1 }, { catalog: CATALOG }, esc);
  assert.match(custom, /Save permissions/);
  assert.match(custom, /Critical risk/);
  assert.match(custom, /Low risk/);
  assert.match(custom, /Super Administrator only/);
  assert.match(custom, /value="legacy\.full_access"[^>]*disabled/);
  assert.match(custom, /Move its 2 members to/);
  assert.match(custom, /id="access-role-create"/);
});

test("the admin team uses roles from the database and protects the signed-in admin", () => {
  const team = [
    { user_id: UUID, display_name: "Me", email: "me@test", role_key: "super_admin", role_name: "Super Administrator", status: "active", is_me: true, effective_permissions: ["users.read"] },
    { user_id: "11111111-1111-4111-8111-111111111111", display_name: "Sam", email: "sam@test", role_key: "custom_support_lite", role_name: "Support Lite", status: "active", is_me: false, effective_permissions: ["users.read", "users.restrict"] },
  ];
  const html = renderAdminAccessSection({ section: "admin-team", query: "", page: 1 }, { catalog: CATALOG, team }, esc);
  assert.match(html, /<option value="custom_support_lite"/);
  assert.doesNotMatch(html, /trust_safety_admin/);
  assert.match(html, /id="access-admin-add"/);
  assert.match(html, /You can't change your own role/);
  assert.match(html, /Effective permissions \(2\)/);
  assert.match(html, /Restrict accounts/);
});

test("the View as user list shows status reasons and disables unverified accounts", () => {
  const html = renderAdminAccessSection({ section: "view-as", role: "client", state: "inactive", query: "", page: 1 }, {
    directory: {
      total: 2, counts: { active: 5, inactive: 2 },
      rows: [
        { user_id: UUID, display_name: "Clara", email: "clara@test", inactive_reasons: ["suspended", "no_recent_activity"], profile_review_status: "approved", created_at: "2026-11-01T00:00:00Z", last_seen_at: null, can_view: true },
        { user_id: "11111111-1111-4111-8111-111111111111", display_name: "New", email: "new@test", inactive_reasons: ["email_not_verified"], profile_review_status: "draft", created_at: "2026-11-01T00:00:00Z", last_seen_at: null, can_view: false },
      ],
    },
    history: [],
  }, esc);
  assert.match(html, /Suspended/);
  assert.match(html, /No activity in 30\+ days/);
  assert.match(html, /data-view-as-start="cad957bb/);
  assert.match(html, /<small>Email not verified<\/small>/);
  assert.match(html, /Clients/);
  assert.match(html, /Inactive<strong>2<\/strong>/);
  assert.match(html, /Administrator accounts are never listed/);
});

test("view-as helpers validate reasons, format the countdown and recognise refusals", () => {
  assert.equal(validateViewAsReason("too short").ok, false);
  assert.equal(validateViewAsReason("  Support ticket 1234 check  ").reason, "Support ticket 1234 check");
  assert.equal(formatCountdown(29 * 60 * 1000 + 5000), "29:05");
  assert.equal(formatCountdown(-10), "00:00");
  assert.equal(viewOnlyErrorKind('{"hint":"workora_view_only"}'), "blocked");
  assert.equal(viewOnlyErrorKind('{"error":"view_only_session"}'), "blocked");
  assert.equal(viewOnlyErrorKind('{"hint":"workora_view_ended"}'), "ended");
  assert.equal(viewOnlyErrorKind('{"message":"other"}'), "");
  assert.equal(isPassiveViewAsWrite("http://x/rest/v1/rpc/mark_conversation_read"), true);
  assert.equal(isPassiveViewAsWrite("http://x/rest/v1/saved_jobs"), false);
  assert.equal(viewAsDestination("client"), "/app/client");
  assert.equal(viewAsInactiveReasonLabel("not_onboarded"), "Onboarding not finished");
});

test("view-as browser state is only trusted when well formed", () => {
  const good = { viewId: UUID, expiresAt: "2026-11-22T12:00:00Z", target: { id: UUID, name: "Felix", role: "freelancer" }, adminSession: { access_token: "a", refresh_token: "r" } };
  assert.equal(normalizeViewAsState(good).target.name, "Felix");
  assert.equal(normalizeViewAsState({ ...good, viewId: "nope" }), null);
  assert.equal(normalizeViewAsState({ ...good, adminSession: null }), null);
  const bar = viewAsBarMarkup(normalizeViewAsState({ ...good, target: { name: "<b>x</b>" } }), 61000, esc);
  assert.match(bar, /Viewing as &lt;b&gt;x&lt;\/b&gt;/);
  assert.match(bar, /\(read-only\)/);
  assert.match(bar, /01:01/);
  assert.match(bar, /data-view-as-exit/);
});

test("the app boots view-as support and the page loads its stylesheet", async () => {
  const main = await source("../public/goworkora/main.js");
  assert.match(main, /createClient\(SUPABASE_URL,SUPABASE_KEY,\{global:\{fetch:createViewAsAwareFetch\(\)\}\}\)/);
  assert.match(main, /await initAdminViewAs\(/);
  const html = await source("../public/goworkora/index.html");
  assert.match(html, /styles\/features\/admin-access\.css/);
  const experience = await source("../public/goworkora/features/admin-control/experience.js");
  assert.doesNotMatch(experience, /\['super_admin','operations_admin'/, "the admin team no longer hard-codes roles");
});

test("database and Edge Function enforce access, read-only and expiry server-side", async () => {
  const roles = await source("../supabase/migrations/20261122100000_admin_roles_and_access.sql");
  for (const fn of ["admin_create_role", "admin_update_role", "admin_set_role_permissions", "admin_delete_role"]) {
    assert.match(roles, new RegExp(`function public\\.${fn}[\\s\\S]*?require_admin_permission\\('admin_roles\\.manage', true\\)`));
  }
  assert.match(roles, /coalesce\(current_setting\('workora\.allow_admin_role_change', true\), ''\) = 'on'/);
  assert.match(roles, /You cannot remove role management from your own role/);
  assert.match(roles, /grant_new_permission_to_super_admin/);

  const viewAs = await source("../supabase/migrations/20261122100100_admin_view_as.sql");
  assert.match(viewAs, /after insert or update or delete on %I\.%I/);
  assert.match(viewAs, /storage' and class\.relname = 'objects'/);
  assert.match(viewAs, /pgrst\.db_pre_request = 'public\.workora_pre_request'/);
  assert.match(viewAs, /require_admin_permission\('users\.view_as', true\)/);
  assert.match(viewAs, /Administrator accounts can never be viewed as a user/);
  assert.match(viewAs, /update auth\.sessions set not_after/);
  assert.match(viewAs, /delete from auth\.sessions where id = view_row\.auth_session_id/);

  const edge = await source("../supabase/functions/admin-view-as/index.ts");
  assert.match(edge, /generateLink\(\{ type: "magiclink"/);
  assert.match(edge, /verifyOtp\(\{ token_hash: tokenHash, type: "magiclink" \}\)/);
  assert.match(edge, /admin_view_as_prepare/);
  assert.match(edge, /requireMfaSession\(request\)/);
  const shared = await source("../supabase/functions/_shared/workora.ts");
  assert.match(shared, /await rejectAdminViewSession\(supabase, token\);\n  return data\.user;/);
});
