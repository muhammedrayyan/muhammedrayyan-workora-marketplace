// Control Centre: Roles & access, Admin team and View as user.
//
// Everything shown here comes from the database (admin_access_catalog,
// admin_team_overview, admin_view_as_*). Every change goes through a
// SECURITY DEFINER function that re-checks the permission and a recent
// authenticator code, so hiding a button is only a convenience.
import { adminCanonicalPath, compactAdminValue, waitingLabel } from './workflow.js?v=fl-pages-20261129';
import { startAdminViewAs } from '../admin-view-as/session.js';
import { validateViewAsReason, viewAsInactiveReasonLabel } from '../admin-view-as/workflow.js';

export const ACCESS_SECTIONS = new Set(['roles', 'admin-team', 'view-as']);
const VIEW_AS_PAGE_SIZE = 25;

export const RISK_LABELS = Object.freeze({
  read: ['Low', 'Read only'],
  standard: ['Medium', 'Makes routine changes'],
  sensitive: ['High', 'Sees or changes sensitive data'],
  critical: ['Critical', 'Changes money, access or the whole platform'],
});

// Feature areas in the order administrators think about them; areas added by
// later permissions appear after these, alphabetically.
export const ACCESS_AREA_ORDER = [
  'Overview', 'Users', 'Approvals', 'Companies', 'Founding beta', 'Marketplace', 'Trust & Safety', 'Support',
  'Finance', 'Credits', 'Content', 'Feature flags', 'Settings', 'Audit', 'Security & system',
  'Admin team', 'Platform internals',
];

export function groupPermissionsByArea(permissions = []) {
  const groups = new Map();
  for (const permission of permissions) {
    const area = permission.area || 'Other';
    if (!groups.has(area)) groups.set(area, []);
    groups.get(area).push(permission);
  }
  const rank = (area) => {
    const index = ACCESS_AREA_ORDER.indexOf(area);
    return index === -1 ? ACCESS_AREA_ORDER.length : index;
  };
  return [...groups.entries()]
    .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
    .map(([area, items]) => ({ area, permissions: items }));
}

// Mirrors admin_normalize_role_permissions so the matrix shows what will be saved.
export function normalizeRolePermissionSelection(selected = [], catalog = []) {
  const known = new Map(catalog.map((item) => [item.permission_key, item]));
  const keys = [...new Set(selected.map(String))].filter((key) => known.has(key) && known.get(key).grantable !== false);
  if (keys.some((key) => known.get(key)?.needs_audit) && !keys.includes('audit.write') && known.has('audit.write')) keys.push('audit.write');
  return keys.sort();
}

export function roleChangeSummary(before = [], after = []) {
  const previous = new Set(before);
  const next = new Set(after);
  return {
    added: [...next].filter((key) => !previous.has(key)).sort(),
    removed: [...previous].filter((key) => !next.has(key)).sort(),
  };
}

export async function loadAdminAccessPayload({ supabase, route }) {
  const data = (result) => { if (result.error) throw result.error; return result.data; };
  if (route.section === 'roles') {
    return { catalog: data(await supabase.rpc('admin_access_catalog')) };
  }
  if (route.section === 'admin-team') {
    const [catalog, team] = await Promise.all([supabase.rpc('admin_access_catalog'), supabase.rpc('admin_team_overview')]);
    return { catalog: data(catalog), team: data(team) || [] };
  }
  if (route.section === 'view-as') {
    const [directory, history] = await Promise.all([
      supabase.rpc('admin_view_as_directory', {
        p_role: route.role || 'freelancer',
        p_state: route.state || 'active',
        p_query: route.query,
        p_limit: VIEW_AS_PAGE_SIZE,
        p_offset: (route.page - 1) * VIEW_AS_PAGE_SIZE,
      }),
      supabase.rpc('admin_view_as_history', { p_limit: 10, p_offset: 0 }),
    ]);
    return { directory: data(directory) || { rows: [], total: 0, counts: {} }, history: data(history) || [] };
  }
  return null;
}

function riskBadge(level, esc) {
  const [label, hint] = RISK_LABELS[level] || RISK_LABELS.standard;
  return `<span class="access-risk access-risk-${esc(level || 'standard')}" title="${esc(hint)}">${esc(label)} risk</span>`;
}

function roleBadges(role) {
  return [
    role.is_locked ? '<span class="access-badge locked">Locked</span>' : '',
    role.is_system ? '<span class="access-badge">Built-in</span>' : '<span class="access-badge custom">Custom</span>',
  ].join('');
}

function matrixMarkup({ catalog, role, editable, esc, formId }) {
  const granted = new Set(role ? role.permissions : []);
  const groups = groupPermissionsByArea(catalog.permissions || []);
  return `<div class="access-matrix" data-access-matrix="${esc(formId)}">${groups.map(({ area, permissions }) => {
    const on = permissions.filter((item) => role?.is_locked || granted.has(item.permission_key)).length;
    return `<fieldset class="access-area"><legend><span>${esc(area)}</span><small data-area-count>${esc(String(on))} of ${esc(String(permissions.length))} on</small></legend>
      ${permissions.map((item) => {
        const checked = role?.is_locked || granted.has(item.permission_key);
        const reserved = item.grantable === false && !role?.is_locked;
        const disabled = !editable || role?.is_locked || reserved;
        return `<label class="access-permission${checked ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}">
          <input type="checkbox" role="switch" name="permission" value="${esc(item.permission_key)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} data-needs-audit="${item.needs_audit ? 'true' : 'false'}">
          <span class="access-switch" aria-hidden="true"></span>
          <span class="access-permission-text"><strong>${esc(item.label)}</strong><small>${esc(item.description)}</small><code>${esc(item.permission_key)}</code></span>
          ${riskBadge(item.risk_level, esc)}
          ${reserved ? '<em class="access-note">Super Administrator only</em>' : ''}
        </label>`;
      }).join('')}
    </fieldset>`;
  }).join('')}</div>`;
}

function renderRoles(route, payload, esc) {
  const catalog = payload.catalog || { roles: [], permissions: [] };
  const roles = catalog.roles || [];
  const selected = roles.find((role) => role.role_key === route.selected) || roles[0];
  const canManage = Boolean(catalog.can_manage_roles);
  const list = `<nav class="access-role-list" aria-label="Roles">${roles.map((role) => {
    const destination = adminCanonicalPath('roles', null, { selected: role.role_key });
    return `<a href="${esc(destination)}" data-admin-route="${esc(destination)}" class="${role.role_key === selected?.role_key ? 'active' : ''}" aria-current="${role.role_key === selected?.role_key ? 'true' : 'false'}">
      <strong>${esc(role.display_name)}</strong>
      <span>${roleBadges(role)}</span>
      <small>${esc(String(role.active_member_count))} active ${Number(role.active_member_count) === 1 ? 'member' : 'members'} · ${esc(String(role.is_locked ? (catalog.permissions || []).length : role.permissions.length))} permissions</small>
    </a>`;
  }).join('')}</nav>`;

  const createForm = canManage ? `<details class="admin-action-box access-create"><summary>Create a role</summary>
    <form id="access-role-create" class="admin-form">
      <label>Role name<input name="display_name" required minlength="3" maxlength="60" placeholder="Support Lite"></label>
      <label>Start with the permissions of<select name="copy_from"><option value="">Nothing (pick below after creating)</option>${roles.filter((role) => !role.is_locked).map((role) => `<option value="${esc(role.role_key)}">${esc(role.display_name)}</option>`).join('')}</select></label>
      <label class="admin-form-wide">Description<textarea name="description" maxlength="500" placeholder="What this role is for and who should have it"></textarea></label>
      <p class="admin-form-wide access-hint">A new role starts with “See the overview” unless you copy another role. Adjust its permissions after creating it.</p>
      <button type="submit">Create role</button>
    </form></details>` : '';

  if (!selected) return `<section class="access-roles">${list}<div>${createForm}</div></section>`;

  const members = Number(selected.member_count || 0);
  const others = roles.filter((role) => role.role_key !== selected.role_key);
  const editable = canManage && !selected.is_locked;
  const detail = `<article class="admin-panel access-role-detail" data-role-key="${esc(selected.role_key)}">
    <div class="admin-panel-heading"><div><span>${selected.is_system ? 'Built-in role' : 'Custom role'}</span><h2>${esc(selected.display_name)}</h2></div><div class="access-role-badges">${roleBadges(selected)}</div></div>
    <p>${esc(selected.description || 'No description yet.')}</p>
    <p class="access-meta">${esc(String(selected.active_member_count))} active of ${esc(String(members))} ${members === 1 ? 'member' : 'members'} · <a href="${esc(adminCanonicalPath('admin-team'))}" data-admin-route="${esc(adminCanonicalPath('admin-team'))}">Open admin team →</a></p>
    ${selected.is_locked ? '<p class="access-locked-note">The Super Administrator always has every permission, including new ones, and cannot be edited. At least one active Super Administrator must remain.</p>' : ''}
    ${editable && !selected.is_system ? `<details class="admin-action-box"><summary>Rename or describe</summary><form id="access-role-update" class="admin-form"><label>Role name<input name="display_name" required minlength="3" maxlength="60" value="${esc(selected.display_name)}"></label><label class="admin-form-wide">Description<textarea name="description" maxlength="500">${esc(selected.description || '')}</textarea></label><button type="submit">Save details</button></form></details>` : ''}
    <form id="access-role-permissions" data-role-key="${esc(selected.role_key)}">
      <div class="access-matrix-heading"><h3>What this role can do</h3>${editable ? '<p>Switch permissions on or off, then save. Permissions that change something also switch on “Record audit entries”.</p>' : canManage ? '' : '<p>You can see this role. Changing it needs the “Manage roles” permission.</p>'}</div>
      ${matrixMarkup({ catalog, role: selected, editable, esc, formId: 'access-role-permissions' })}
      ${editable ? '<div class="access-save-bar"><span data-access-pending>No unsaved changes</span><button type="reset">Undo changes</button><button type="submit">Save permissions</button></div>' : ''}
    </form>
    ${editable && !selected.is_system ? `<details class="admin-action-box access-danger"><summary>Delete this role</summary><form id="access-role-delete" class="admin-form">
      ${members ? `<label>Move its ${esc(String(members))} ${members === 1 ? 'member' : 'members'} to<select name="reassign_to" required><option value="">Choose a role</option>${others.map((role) => `<option value="${esc(role.role_key)}">${esc(role.display_name)}</option>`).join('')}</select></label><p class="access-hint">Moved administrators are signed out so their new access applies straight away.</p>` : '<p class="access-hint">No one has this role, so it can be deleted.</p>'}
      <button type="submit" class="admin-danger-button">Delete role</button></form></details>` : ''}
  </article>`;
  return `<section class="access-roles"><div class="access-role-column">${list}${createForm}</div>${detail}</section>`;
}

function permissionChips(keys, catalog, esc) {
  const known = new Map((catalog.permissions || []).map((item) => [item.permission_key, item]));
  const groups = groupPermissionsByArea(keys.map((key) => known.get(key) || { permission_key: key, label: key, area: 'Other', risk_level: 'standard' }));
  if (!groups.length) return '<p class="access-hint">No permissions. This administrator cannot open any Control Centre section.</p>';
  return `<div class="access-effective">${groups.map(({ area, permissions }) => `<div><strong>${esc(area)}</strong><span>${permissions.map((item) => `<span class="access-chip access-chip-${esc(item.risk_level)}" title="${esc(item.description || '')}">${esc(item.label)}</span>`).join('')}</span></div>`).join('')}</div>`;
}

function renderTeam(route, payload, esc) {
  const catalog = payload.catalog || { roles: [], permissions: [] };
  const team = payload.team || [];
  const canManage = Boolean(catalog.can_manage_team);
  const roles = catalog.roles || [];
  const myRole = catalog.me?.role;
  const roleOptions = (current, isMe) => roles
    .filter((role) => !(role.role_key === 'super_admin' && myRole !== 'super_admin' && current !== 'super_admin'))
    .map((role) => `<option value="${esc(role.role_key)}" ${role.role_key === current ? 'selected' : ''} ${isMe && role.role_key !== current ? 'disabled' : ''}>${esc(role.display_name)}</option>`).join('');
  const addForm = canManage ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Assign a role</span><h2>Add an administrator</h2></div><strong>Fresh authenticator code needed</strong></div>
    <p>Enter the email of an existing administrator account. Client and freelancer accounts can't be made administrators; create a separate administrator account with the provisioning tool first.</p>
    <form id="access-admin-add" class="admin-form"><label>Email<input name="email" type="email" required maxlength="254" placeholder="name@goworkora.com"></label><label>Role<select name="role_key" required><option value="">Choose a role</option>${roleOptions('', false)}</select></label><button type="submit">Add administrator</button></form></article>` : '';
  const rows = team.length ? `<section class="access-team">${team.map((member) => `<article class="access-member ${member.status === 'active' ? '' : 'is-inactive'}" data-member="${esc(member.user_id)}">
      <div class="access-member-head"><span class="admin-avatar" aria-hidden="true">${esc(String(member.display_name || 'A').slice(0, 2).toUpperCase())}</span>
        <div><strong>${esc(member.display_name)}${member.is_me ? ' <em>(you)</em>' : ''}</strong><small>${esc(member.email)}</small></div>
        <span class="admin-status ${member.status === 'active' ? 'positive' : 'negative'}">${member.status === 'active' ? 'Active' : 'Inactive'}</span>
        <span class="access-badge">${esc(member.role_name)}</span>
        <small>${member.mfa_enrolled ? 'Authenticator set up' : 'No authenticator yet'} · Last sign-in ${esc(compactAdminValue(member.last_sign_in_at))}</small>
      </div>
      <details class="access-member-permissions"><summary>Effective permissions (${esc(String((member.effective_permissions || []).length))})</summary>${member.status === 'active' ? permissionChips(member.effective_permissions || [], catalog, esc) : '<p class="access-hint">Inactive administrators have no access.</p>'}</details>
      ${canManage ? `<form class="admin-form access-member-form" data-membership-form="${esc(member.user_id)}"><label>Role<select name="role" ${member.is_me ? 'disabled title="Ask another administrator to change your role"' : ''}>${roleOptions(member.role_key, member.is_me)}</select></label><label>Access<select name="status" ${member.is_me ? 'disabled' : ''}><option value="active" ${member.status === 'active' ? 'selected' : ''}>Active</option><option value="inactive" ${member.status === 'inactive' ? 'selected' : ''}>Deactivated</option></select></label>${member.is_me ? '<p class="access-hint">You can\'t change your own role or access.</p>' : '<button type="submit">Save access</button>'}</form>` : ''}
    </article>`).join('')}</section>` : '<div class="admin-empty"><h2>No administrators</h2><p>Administrators appear here once provisioned.</p></div>';
  return `<section class="admin-detail-stack">${addForm}${rows}</section>`;
}

const REVIEW_LABELS = { draft: 'Not submitted', pending: 'Pending approval', changes_requested: 'Changes requested', approved: 'Approved', rejected: 'Not approved' };

function renderViewAs(route, payload, esc) {
  const directory = payload.directory || { rows: [], total: 0, counts: {} };
  const role = route.role || 'freelancer';
  const state = route.state || 'active';
  const tab = (params, label, active, count) => {
    const destination = adminCanonicalPath('view-as', null, params);
    return `<a href="${esc(destination)}" data-admin-route="${esc(destination)}" class="${active ? 'active' : ''}" aria-current="${active ? 'page' : 'false'}">${esc(label)}${count === undefined ? '' : `<strong>${esc(String(count))}</strong>`}</a>`;
  };
  const roleTabs = `<nav class="admin-approval-roles" aria-label="Account type">${tab({ role: 'freelancer', state: state === 'inactive' ? 'inactive' : null, q: route.query }, 'Freelancers', role === 'freelancer')}${tab({ role: 'client', state: state === 'inactive' ? 'inactive' : null, q: route.query }, 'Clients', role === 'client')}</nav>`;
  const stateTabs = `<nav class="admin-approval-tabs" aria-label="Account state">${tab({ role, q: route.query }, 'Active', state === 'active', directory.counts?.active ?? 0)}${tab({ role, state: 'inactive', q: route.query }, 'Inactive', state === 'inactive', directory.counts?.inactive ?? 0)}</nav>`;
  const search = `<form class="admin-filterbar admin-filterbar-single" id="view-as-search"><label><span>Search by name or email</span><input name="q" value="${esc(route.query)}" placeholder="Name or email" maxlength="120"></label><button type="submit">Search</button>${route.query ? `<a href="${esc(adminCanonicalPath('view-as', null, { role, state: state === 'inactive' ? 'inactive' : null }))}" data-admin-route="${esc(adminCanonicalPath('view-as', null, { role, state: state === 'inactive' ? 'inactive' : null }))}">Clear</a>` : ''}</form>`;
  const definition = '<p class="access-hint">Inactive means suspended, restricted, email not verified, onboarding not finished, or no sign-in or activity for 30 days or more. Administrator accounts are never listed.</p>';
  const rows = directory.rows || [];
  const joined = (value) => (value ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
  const table = rows.length ? `<div class="view-as-table-wrap" tabindex="0" role="region" aria-label="Accounts you can view (scrolls sideways on small screens)"><table class="view-as-table"><thead><tr><th scope="col">Member</th><th scope="col">Status</th><th scope="col">Approval</th><th scope="col">Joined</th><th scope="col">Last seen</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>${rows.map((row) => `<tr>
      <td class="view-as-member"><strong>${esc(row.display_name)}</strong>${row.is_demo ? ' <span class="access-badge">Demo</span>' : ''}<small>${esc(row.email)}</small></td>
      <td>${(row.inactive_reasons || []).length ? (row.inactive_reasons || []).map((reason) => `<span class="admin-status negative">${esc(viewAsInactiveReasonLabel(reason))}</span>`).join(' ') : '<span class="admin-status positive">Active</span>'}</td>
      <td>${esc(REVIEW_LABELS[row.profile_review_status] || row.profile_review_status || '—')}</td>
      <td class="view-as-date" title="${esc(compactAdminValue(row.created_at))}">${esc(joined(row.created_at))}</td>
      <td class="view-as-date" title="${esc(row.last_seen_at ? compactAdminValue(row.last_seen_at) : '')}">${esc(row.last_seen_at ? `${waitingLabel(row.last_seen_at)} ago` : 'Never')}</td>
      <td class="view-as-action">${row.can_view ? `<button type="button" class="view-as-start" data-view-as-start="${esc(row.user_id)}" data-view-as-name="${esc(row.display_name)}">View as</button>` : '<small>Email not verified</small>'}</td>
    </tr>`).join('')}</tbody></table></div>` : `<div class="admin-empty"><h2>No ${state} ${role}s</h2><p>${route.query ? 'Try a different search.' : 'Accounts appear here as they join.'}</p></div>`;
  const total = Number(directory.total || 0);
  const maxPage = Math.max(1, Math.ceil(total / VIEW_AS_PAGE_SIZE));
  const pages = total > VIEW_AS_PAGE_SIZE || route.page > 1 ? `<nav class="admin-pagination" aria-label="Results pagination"><button type="button" data-view-as-page="${route.page - 1}" ${route.page <= 1 ? 'disabled' : ''}>← Previous</button><span>Page ${esc(String(route.page))} of ${esc(String(maxPage))}</span><button type="button" data-view-as-page="${route.page + 1}" ${route.page >= maxPage ? 'disabled' : ''}>Next →</button></nav>` : '';
  const history = payload.history || [];
  const historyPanel = `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Audit</span><h2>Recent account views</h2></div><strong>${esc(String(history.length))}</strong></div>${history.length ? `<div class="admin-record-stack">${history.map((item) => `<article><div><strong>${esc(item.admin_name || 'Administrator')} viewed ${esc(item.target_name || 'an account')}</strong><small>${esc(item.reason)}</small></div><span class="admin-status ${item.is_open ? 'warning' : 'neutral'}">${item.is_open ? 'Open' : esc(item.end_reason ? `Ended (${item.end_reason})` : 'Ended')}</span><time>${esc(compactAdminValue(item.started_at))}</time></article>`).join('')}</div>` : '<p class="access-hint">No account views yet.</p>'}</article>`;
  return `<section class="admin-detail-stack view-as-section">
    <article class="admin-panel view-as-explainer"><div class="admin-panel-heading"><div><span>Read-only</span><h2>See GoWorkora exactly as a member sees it</h2></div><strong>Fresh authenticator code needed</strong></div><p>Choose a freelancer or client and give a reason. You'll see their account for up to 30 minutes. Nothing can be changed: sending messages, saving, paying and uploading are all blocked by the database. Every view is recorded in the audit history.</p></article>
    ${roleTabs}${stateTabs}${search}${definition}${table}${pages}${historyPanel}
  </section>`;
}

export function renderAdminAccessSection(route, payload, esc) {
  if (route.section === 'roles') return renderRoles(route, payload || {}, esc);
  if (route.section === 'admin-team') return renderTeam(route, payload || {}, esc);
  if (route.section === 'view-as') return renderViewAs(route, payload || {}, esc);
  return '';
}

function viewAsDialog(name, esc) {
  const dialog = document.createElement('dialog');
  dialog.className = 'admin-message-dialog view-as-dialog';
  dialog.innerHTML = `<form method="dialog" class="view-as-dialog-close"><button aria-label="Cancel">×</button></form>
    <span>Read-only account view</span><h2>View as ${esc(name)}</h2>
    <p>You'll be switched into this account for 30 minutes. Nothing can be changed, and the view is recorded in the audit history with your reason.</p>
    <form id="view-as-reason-form" class="admin-form"><label class="admin-form-wide">Why do you need to view this account?<textarea name="reason" required minlength="10" maxlength="1000" placeholder="For example: support ticket 1234, member says their dashboard is empty"></textarea></label><p class="view-as-dialog-error" role="alert" hidden></p><button type="submit">Start read-only view</button></form>`;
  return dialog;
}

export function bindAdminAccessSection({ route, view, supabase, onNavigate, onReload, onHighRisk, onError, onNotice, esc, reason }) {
  const payload = view.payload || {};
  const rpc = async (name, args) => { const result = await supabase.rpc(name, args); if (result.error) throw result.error; return result.data; };

  // Roles: create, rename, matrix save, delete.
  document.querySelector('#access-role-create')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = event.currentTarget;
    const why = await reason(); if (!why) return;
    const form = new FormData(target);
    const name = String(form.get('display_name') || '').trim();
    if (name.length < 3) return onError('Give the role a name of at least 3 characters.');
    const copyFrom = (payload.catalog?.roles || []).find((role) => role.role_key === form.get('copy_from'));
    const permissions = copyFrom ? copyFrom.permissions : ['overview.read'];
    void onHighRisk(async () => {
      const roleKey = await rpc('admin_create_role', { p_display_name: name, p_description: String(form.get('description') || ''), p_permissions: permissions, p_reason: why });
      onNotice(`The role “${name}” was created. Choose its permissions below.`);
      onNavigate(adminCanonicalPath('roles', null, { selected: roleKey }));
    });
  });
  document.querySelector('#access-role-update')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = event.currentTarget;
    const why = await reason(); if (!why) return;
    const form = new FormData(target);
    const roleKey = document.querySelector('.access-role-detail')?.dataset.roleKey;
    void onHighRisk(async () => {
      await rpc('admin_update_role', { p_role_key: roleKey, p_display_name: String(form.get('display_name') || ''), p_description: String(form.get('description') || ''), p_reason: why });
      onNotice('Role details saved.'); await onReload();
    });
  });
  const matrixForm = document.querySelector('#access-role-permissions');
  if (matrixForm) {
    const catalogPermissions = payload.catalog?.permissions || [];
    const role = (payload.catalog?.roles || []).find((item) => item.role_key === matrixForm.dataset.roleKey);
    const selection = () => [...matrixForm.querySelectorAll('input[name="permission"]:checked')].map((input) => input.value);
    const refresh = () => {
      const normalized = normalizeRolePermissionSelection(selection(), catalogPermissions);
      const audit = matrixForm.querySelector('input[value="audit.write"]');
      if (audit && !audit.disabled && normalized.includes('audit.write') && !audit.checked) audit.checked = true;
      matrixForm.querySelectorAll('.access-permission').forEach((label) => label.classList.toggle('is-on', Boolean(label.querySelector('input')?.checked)));
      matrixForm.querySelectorAll('.access-area').forEach((area) => {
        const inputs = [...area.querySelectorAll('input[name="permission"]')];
        const count = area.querySelector('[data-area-count]');
        if (count) count.textContent = `${inputs.filter((input) => input.checked).length} of ${inputs.length} on`;
      });
      const { added, removed } = roleChangeSummary(role?.permissions || [], normalized);
      const pending = matrixForm.querySelector('[data-access-pending]');
      if (pending) pending.textContent = added.length || removed.length ? `${added.length} to switch on · ${removed.length} to switch off` : 'No unsaved changes';
    };
    matrixForm.addEventListener('change', refresh);
    matrixForm.addEventListener('reset', () => setTimeout(refresh, 0));
    matrixForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const why = await reason(); if (!why) return;
      const permissions = normalizeRolePermissionSelection(selection(), catalogPermissions);
      if (!permissions.length) return onError('A role needs at least one permission. Delete the role instead if it is no longer needed.');
      const { added, removed } = roleChangeSummary(role?.permissions || [], permissions);
      if (!added.length && !removed.length) return onNotice('There are no changes to save.');
      void onHighRisk(async () => {
        await rpc('admin_set_role_permissions', { p_role_key: matrixForm.dataset.roleKey, p_permissions: permissions, p_reason: why });
        onNotice(`Permissions saved: ${added.length} switched on, ${removed.length} switched off. Administrators with this role get the change immediately.`);
        await onReload(true);
      });
    });
  }
  document.querySelector('#access-role-delete')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = event.currentTarget;
    const why = await reason(); if (!why) return;
    const roleKey = document.querySelector('.access-role-detail')?.dataset.roleKey;
    const reassign = String(new FormData(target).get('reassign_to') || '') || null;
    void onHighRisk(async () => {
      await rpc('admin_delete_role', { p_role_key: roleKey, p_reassign_to: reassign, p_reason: why });
      onNotice('The role was deleted.');
      onNavigate(adminCanonicalPath('roles'));
    });
  });

  // Admin team: add by email, change role/status.
  document.querySelector('#access-admin-add')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = event.currentTarget;
    const why = await reason(); if (!why) return;
    const form = new FormData(target);
    void onHighRisk(async () => {
      await rpc('admin_add_admin', { p_email: String(form.get('email') || '').trim(), p_role_key: form.get('role_key'), p_reason: why });
      onNotice('Administrator added. They need to sign in again and verify their authenticator.'); await onReload(true);
    });
  });
  document.querySelectorAll('.access-member-form[data-membership-form]').forEach((formElement) => formElement.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = event.currentTarget;
    const why = await reason(); if (!why) return;
    const form = new FormData(target);
    void onHighRisk(async () => {
      await rpc('admin_update_membership', { p_user_id: target.dataset.membershipForm, p_role_key: form.get('role'), p_status: form.get('status'), p_reason: why });
      onNotice('Access updated. The administrator was signed out so the change applies straight away.'); await onReload(true);
    });
  }));

  // View as user.
  document.querySelector('#view-as-search')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('q') || '').trim();
    onNavigate(adminCanonicalPath('view-as', null, { role: route.role || 'freelancer', state: route.state, q: query }));
  });
  document.querySelectorAll('[data-view-as-page]').forEach((button) => button.addEventListener('click', () => {
    onNavigate(adminCanonicalPath('view-as', null, { role: route.role || 'freelancer', state: route.state, q: route.query, page: button.dataset.viewAsPage }));
  }));
  document.querySelectorAll('[data-view-as-start]').forEach((button) => button.addEventListener('click', () => {
    const dialog = viewAsDialog(button.dataset.viewAsName || 'this account', esc);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove());
    dialog.showModal();
    dialog.querySelector('#view-as-reason-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const check = validateViewAsReason(new FormData(event.currentTarget).get('reason'));
      const error = dialog.querySelector('.view-as-dialog-error');
      if (!check.ok) { error.textContent = check.message; error.hidden = false; return; }
      const submit = event.currentTarget.querySelector('button[type="submit"]');
      submit.disabled = true; submit.textContent = 'Opening…';
      dialog.close();
      const config = globalThis.WORKORA_CONFIG || {};
      void onHighRisk(() => startAdminViewAs({
        supabase,
        supabaseUrl: config.supabaseUrl,
        publishableKey: config.supabasePublishableKey,
        targetUserId: button.dataset.viewAsStart,
        reason: check.reason,
      }));
    });
  }));
}
