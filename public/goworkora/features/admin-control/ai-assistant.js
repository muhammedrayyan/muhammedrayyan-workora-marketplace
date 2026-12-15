// Control Center: AI hiring assistant usage. Counts, recent chats (metadata
// only: who, status, how many messages, the job it produced) and talent-match
// runs, from admin_ai_assistant_overview (marketplace.read). Chat text is
// never loaded here. The assistant is switched on or off with the
// ai_hiring_assistant flag on the Feature flags page.
import { adminCanonicalPath, compactAdminValue } from './workflow.js?v=fl-pages-20261129';

export async function loadAiAssistantAdmin(supabase) {
  const result = await supabase.rpc('admin_ai_assistant_overview', { p_limit: 25 });
  if (result.error) throw result.error;
  return result.data || {};
}

const n = (value) => Number(value || 0).toLocaleString('en');

function userLink(id, name, esc) {
  if (!id) return '—';
  const href = adminCanonicalPath('users', id);
  return `<a href="${esc(href)}" data-admin-route="${esc(href)}">${esc(name || 'Member')}</a>`;
}

function jobLink(id, title, esc) {
  if (!id) return '—';
  const href = adminCanonicalPath('jobs', null, { q: id });
  return `<a href="${esc(href)}" data-admin-route="${esc(href)}">${esc(title || 'Task')}</a>`;
}

export function renderAiAssistantAdmin(payload, esc) {
  const counts = payload?.counts || {};
  const ai = payload?.ai_requests_30d || {};
  const aiLine = (key) => { const row = ai[key] || {}; return `${n(row.succeeded)} ok · ${n(row.failed)} failed · ${n(row.refused)} refused`; };
  const flagHref = adminCanonicalPath('feature-flags');
  const tiles = [
    ['Chats', n(counts.threads), `${n(counts.threads_7d)} new in 7 days`],
    ['Clients using it', n(counts.clients_7d), 'active in the last 7 days'],
    ['Tasks posted from chat', n(counts.jobs_posted), 'through the normal task path'],
    ['Client messages', n(counts.client_messages_24h), 'in the last 24 hours'],
    ['Talent matches', n(counts.match_runs), `${n(counts.match_runs_7d)} in 7 days`],
  ].map(([label, value, hint]) => `<div class="admin-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(hint)}</small></div>`).join('');
  const threads = (payload?.recent_threads || []).map((row) => `<tr><td>${userLink(row.owner_user_id, row.owner_name, esc)}</td><td><span class="admin-status ${row.status === 'posted' ? 'positive' : row.status === 'discarded' ? 'warning' : ''}">${esc(row.status)}</span></td><td>${esc(n(row.message_count))}</td><td>${esc(row.draft_source === 'ai' ? 'Ora' : row.draft_source === 'rules' ? 'Automatic check' : '—')}</td><td>${jobLink(row.job_id, row.job_title, esc)}</td><td>${esc(compactAdminValue(row.updated_at))}</td></tr>`).join('');
  const matches = (payload?.recent_matches || []).map((row) => `<tr><td>${jobLink(row.job_id, row.job_title, esc)}</td><td>${userLink(row.requested_by_user_id, row.requested_by_name, esc)}</td><td>${esc(row.source === 'ai' ? 'Ora' : 'Automatic check')}</td><td>${esc(n(row.candidate_count))}</td><td>${userLink(row.top_pick_user_id, row.top_pick_name, esc)}</td><td>${esc(compactAdminValue(row.created_at))}</td></tr>`).join('');
  return `<article class="admin-panel admin-ai-assistant" aria-labelledby="admin-ai-heading">
    <div class="admin-panel-heading"><div><span>AI</span><h2 id="admin-ai-heading">Hire with AI usage</h2></div><small>Assistant is <strong class="admin-status ${payload?.flag_enabled ? 'positive' : 'warning'}">${payload?.flag_enabled ? 'on' : 'off'}</strong> · <a href="${esc(flagHref)}" data-admin-route="${esc(flagHref)}">Switch it in Feature flags (ai_hiring_assistant)</a></small></div>
    <div class="admin-metrics">${tiles}</div>
    <p class="admin-notes-empty">AI calls in the last 30 days: drafting ${esc(aiLine('hiring_assistant'))}; talent matching ${esc(aiLine('talent_match'))}. Replies without AI use the automatic check and are not counted as AI calls.</p>
    <h3>Recent chats</h3>
    <p class="admin-notes-empty">Only details about each chat are shown. What members wrote stays private.</p>
    ${threads ? `<div class="admin-table-wrap" tabindex="0" role="region" aria-label="Recent assistant chats (scrolls sideways on small screens)"><table><thead><tr><th scope="col">Client</th><th scope="col">Status</th><th scope="col">Messages</th><th scope="col">Draft by</th><th scope="col">Task</th><th scope="col">Last activity</th></tr></thead><tbody>${threads}</tbody></table></div>` : '<p class="admin-notes-empty">No chats yet.</p>'}
    <h3>Talent-match log</h3>
    ${matches ? `<div class="admin-table-wrap" tabindex="0" role="region" aria-label="Talent match runs (scrolls sideways on small screens)"><table><thead><tr><th scope="col">Task</th><th scope="col">Run by</th><th scope="col">Reasons by</th><th scope="col">Candidates</th><th scope="col">Top pick</th><th scope="col">When</th></tr></thead><tbody>${matches}</tbody></table></div>` : '<p class="admin-notes-empty">No talent matches yet.</p>'}
  </article>`;
}
