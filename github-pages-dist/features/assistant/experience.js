// "Hire with AI": a chat where a client describes the work in plain words.
// The assistant asks at most one short round of questions, then writes a
// complete job post: overview, deliverables, what the work involves, must-have
// and nice-to-have requirements, what the client provides, what is not
// included, a milestone plan with "done means" checks, screening questions and
// why the budget is what it is, plus a post-strength score. The client refines
// it in the chat or edits any section on the card, and posts it through the same
// save_client_job path as the job editor, and then ranks freelancers for it
// through three lenses. Every reply says whether Ora or the
// automatic (rule-based) check wrote it. Chats are stored per client.
// The assistant is part of Pro and Team: when the client's plan has no AI
// (or the server answers 402) an upgrade card replaces the composer.
import {
  ASSISTANT_FLAG,
  STARTER_PROMPTS,
  assistantErrorDetails,
  assistantPath,
  assistantUpgradeMarkup,
  candidateFacts,
  draftBudgetLabel,
  draftToJobParams,
  isAssistantLockCode,
  jobFromSearch,
  lensesFor,
  orderedCandidates,
  sourceLabel,
  threadFromSearch,
  LEVEL_LABELS,
} from './workflow.js?v=fl-pages-20261129';
import { safeMarketplaceError } from '../jobs/workflow.js?v=fl-pages-20261129';
import { loadClientFeatureFlags } from '../../shared/payment-mode.js';
import { loadClientCompanyAccess } from '../../shared/client-access.js?v=20260823';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { profileApprovalErrorMessage } from '../../shared/profile-review.js?v=fl-pages-20261129';
import { safePublicDisplayName, safePublicProfessionalTitle } from '../../shared/public-privacy.js?v=20260811';
import { loadRecruitingJobs, openInviteDialog } from '../talent/actions.js?v=fl-pages-20261129';
import { openTalentContactDialog } from '../messaging/contact.js';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
const lines = (value) => esc(value).replace(/\n/g, '<br>');
const shortDate = (value) => { try { return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value)); } catch { return ''; } };

let state = null;

/** Shows or hides every "Hire with AI" entry point from the feature flag (CSS keys off the attribute). */
export async function syncAssistantEntryPoints(supabase) {
  const flags = await loadClientFeatureFlags(supabase).catch(() => ({}));
  document.documentElement.dataset.aiAssistant = flags?.[ASSISTANT_FLAG] === true ? 'on' : 'off';
  return flags?.[ASSISTANT_FLAG] === true;
}

export function unmountHiringAssistant() {
  state = null;
}

function page(inner) {
  return `<div class="pages-account pages-account--client aia-page"><div class="pages-account-container aia-container">${inner}</div></div>`;
}

function badge(source) {
  return `<span class="aia-source aia-source-${source === 'ai' ? 'ai' : 'rules'}" title="${source === 'ai' ? 'Written by Ora (Claude)' : 'Written by GoWorkora’s automatic check, without AI'}">${esc(sourceLabel(source))}</span>`;
}

function sidebarMarkup() {
  const { threads, threadId, jobs, access } = state;
  const list = threads.length
    ? threads.map((thread) => `<li><a href="${esc(assistantPath(thread.id))}" data-aia-route="${esc(assistantPath(thread.id))}" ${thread.id === threadId ? 'aria-current="page"' : ''}><strong>${esc(thread.title)}</strong><small>${esc(shortDate(thread.updated_at))}${thread.status === 'posted' ? ' · Posted' : thread.status === 'discarded' ? ' · Discarded' : ''}</small></a></li>`).join('')
    : '<li class="aia-empty-list">Your chats will appear here.</li>';
  const matcher = access.canRecruit && jobs.length
    ? `<form class="aia-match-form" id="aia-match-form"><label for="aia-match-job">Find talent for an open task</label><select id="aia-match-job">${jobs.map((job) => `<option value="${esc(job.id)}">${esc(job.title)}</option>`).join('')}</select><button type="submit" class="aia-btn aia-btn-ghost">Find talent</button></form>`
    : '';
  return `<aside class="aia-sidebar"><details class="aia-history" ${window.matchMedia?.('(max-width: 820px)').matches ? '' : 'open'}><summary>Your chats <span>${threads.length}</span></summary>
    <a class="aia-btn aia-btn-primary aia-new" href="${esc(assistantPath())}" data-aia-route="${esc(assistantPath())}">+ New chat</a>
    <ul class="aia-thread-list">${list}</ul>${matcher}</details></aside>`;
}

function welcomeMarkup() {
  return `<div class="aia-welcome"><span class="aia-spark" aria-hidden="true">✦</span><h2>What do you need done?</h2><p>Describe it the way you would to a friend: what you want, roughly your budget and when. I will write the task post, then find freelancers who fit.</p>
    ${state.locked ? '' : `<div class="aia-starters" role="list">${STARTER_PROMPTS.map((prompt) => `<button type="button" role="listitem" class="aia-starter" data-aia-starter="${esc(prompt)}">${esc(prompt)}</button>`).join('')}</div>`}</div>`;
}

const listItems = (items = []) => items.map((item) => `<li>${esc(item)}</li>`).join('');
const LOCATION_LABELS = { remote: 'Remote', onsite: 'On site', hybrid: 'Hybrid' };

function section(title, inner, extra = '') {
  return inner ? `<section class="aia-sec ${extra}"><h4>${esc(title)}</h4>${inner}</section>` : '';
}

function strengthMarkup(strength) {
  if (!strength || !Number.isFinite(Number(strength.score))) return '';
  const score = Math.max(0, Math.min(100, Number(strength.score)));
  return `<div class="aia-strength" data-band="${score >= 85 ? 'strong' : score >= 65 ? 'good' : 'weak'}"><div class="aia-strength-head"><strong>Post strength: ${esc(strength.label || '')}</strong><span>${esc(score)}/100</span></div><div class="aia-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${esc(score)}" aria-label="Post strength"><i style="width:${score}%"></i></div>${strength.tips?.length ? `<ul class="aia-tips">${listItems(strength.tips)}</ul>` : ''}</div>`;
}

function milestonesMarkup(draft) {
  if (draft.engagement_type !== 'fixed' || !draft.milestones?.length) return '';
  const total = Number(draft.budget_max) || Number(draft.budget_min) || 0;
  return `<ol class="aia-milestones">${draft.milestones.map((step) => `<li><div><strong>${esc(step.title)}</strong><span>${esc(step.share_percent)}%${total ? ` · about ${esc(draftBudgetLabel({ engagement_type: 'fixed', budget_min: Math.round(total * step.share_percent / 100), budget_max: Math.round(total * step.share_percent / 100) }).replace(' fixed price', ''))}` : ''} · by day ${esc(step.due_in_days)}</span></div>${step.done_means?.length ? `<ul class="aia-done">${listItems(step.done_means)}</ul>` : ''}</li>`).join('')}</ol>`;
}

function improveMarkup(draft, active) {
  const questions = (draft.open_questions || []).slice(0, 3);
  const assumptions = draft.assumptions || [];
  if (!active || (!questions.length && !assumptions.length)) return '';
  return `<div class="aia-improve"><h4>Make this post stronger</h4>${assumptions.length ? `<ul class="aia-assume">${listItems(assumptions)}</ul>` : ''}${questions.length ? `<p>Answer in the chat and I will update the post:</p><div class="aia-chips">${questions.map((question) => `<button type="button" class="aia-chip-btn" data-aia-answer="${esc(question)}">${esc(question)}</button>`).join('')}</div>` : ''}</div>`;
}

function draftCard(draft, { active, thread, job }) {
  const posted = job && job.status && job.status !== 'draft';
  const editable = active && !posted && thread.status === 'open';
  if (editable && state.editing) return editorMarkup(draft);
  const actions = editable
    ? `<div class="aia-card-actions"><button type="button" class="aia-btn aia-btn-primary" data-aia-post ${state.access.canManageJobs ? '' : 'disabled title="Only company owners, administrators and hiring managers can post tasks"'}>Post task</button><button type="button" class="aia-btn aia-btn-ghost" data-aia-edit-sections>Edit sections</button><button type="button" class="aia-btn aia-btn-ghost" data-aia-edit ${state.access.canManageJobs ? '' : 'disabled'}>Open in full editor</button><button type="button" class="aia-btn aia-btn-quiet" data-aia-discard>Discard</button></div>`
    : posted && active ? `<div class="aia-card-actions"><a class="aia-btn aia-btn-ghost" href="/app/jobs/${esc(job.slug)}" data-aia-route="/app/jobs/${esc(job.slug)}">View task post</a>${state.access.canRecruit ? '<button type="button" class="aia-btn aia-btn-primary" data-aia-rematch>Find talent again</button>' : ''}</div>` : '';
  const location = `${LOCATION_LABELS[draft.location_type] || 'Remote'}${draft.allowed_countries?.length ? ` · ${draft.allowed_countries.join(', ')}` : ''}`;
  const head = `<header><span>${posted && active ? 'Posted task' : active ? 'Draft task post' : 'Earlier draft'}</span><h3>${esc(draft.title)}</h3>
      <p class="aia-meta">${esc(draft.category)} · ${esc(LEVEL_LABELS[draft.experience_level] || draft.experience_level)} · ${esc(draft.duration || 'Flexible timeline')}${draft.weekly_hours ? ` · ${esc(draft.weekly_hours)} h/week` : ''} · ${esc(location)}</p>
      <p class="aia-budget"><strong>${esc(draftBudgetLabel(draft))}</strong>${draft.budget_estimated ? ' <small>Estimate</small>' : ''}</p>${draft.budget_reason ? `<p class="aia-reason">${esc(draft.budget_reason)}</p>` : ''}</header>`;
  if (!active) return `<article class="aia-draft aia-draft-old" aria-label="Earlier draft">${head}</article>`;
  const deliverables = (draft.deliverables || []).map((item) => `<li><strong>${esc(item.item)}</strong>${item.detail ? `<span>${esc(item.detail)}</span>` : ''}</li>`).join('');
  return `<article class="aia-draft" aria-label="Draft task post">${head}
    ${strengthMarkup(draft.strength)}
    ${draft.summary ? `<p class="aia-summary">${esc(draft.summary)}</p>` : ''}
    <div class="aia-skills" aria-label="Skills">${(draft.skills || []).map((skill) => `<span>${esc(skill)}</span>`).join('')}</div>
    ${section('What you’ll deliver', deliverables ? `<ul class="aia-deliverables">${deliverables}</ul>` : '', 'aia-sec-wide')}
    <div class="aia-card-grid">
      ${section('What the work involves', draft.responsibilities?.length ? `<ul>${listItems(draft.responsibilities)}</ul>` : '')}
      ${section('Must have', draft.must_have?.length ? `<ul>${listItems(draft.must_have)}</ul>` : '')}
      ${section('Nice to have', draft.nice_to_have?.length ? `<ul>${listItems(draft.nice_to_have)}</ul>` : '')}
      ${section('What you’ll provide', draft.client_provides?.length ? `<ul>${listItems(draft.client_provides)}</ul>` : '')}
      ${section('Not included', draft.out_of_scope?.length ? `<ul>${listItems(draft.out_of_scope)}</ul>` : '')}
      ${section('Screening questions', draft.screening_questions?.length ? `<ol>${listItems(draft.screening_questions)}</ol>` : '')}
    </div>
    ${section(draft.engagement_type === 'fixed' ? 'Milestone plan' : 'How the work will run', draft.engagement_type === 'fixed' ? milestonesMarkup(draft) : `<p>Hourly${draft.weekly_hours ? `, about ${esc(draft.weekly_hours)} hours a week` : ''}, tracked in the GoWorkora timesheet, with a weekly check-in.</p>`, 'aia-sec-wide')}
    ${section('Done means (whole task)', draft.done_means?.length ? `<ul class="aia-done">${listItems(draft.done_means)}</ul>` : '', 'aia-sec-wide')}
    ${improveMarkup(draft, editable)}
    <details class="aia-desc"><summary>See the post as freelancers will read it</summary><p>${lines(draft.description)}</p></details>
    ${actions}
  </article>`;
}

const asLines = (items = []) => esc((items || []).join('\n'));

function editorMarkup(draft) {
  const fixed = draft.engagement_type === 'fixed';
  const area = (name, label, value, hint = 'One per line') => `<label class="aia-field"><span>${esc(label)} <small>${esc(hint)}</small></span><textarea name="${name}" rows="4">${value}</textarea></label>`;
  const rows = (draft.milestones || []).map((step, index) => milestoneRow(step, index)).join('');
  return `<form class="aia-draft aia-editor" id="aia-editor" aria-label="Edit task post" novalidate>
    <header><span>Edit task post</span><h3>Change any section, then save</h3></header>
    <label class="aia-field"><span>Title</span><input name="title" maxlength="120" value="${esc(draft.title)}" required></label>
    <label class="aia-field"><span>Overview</span><textarea name="summary" rows="3" maxlength="700">${esc(draft.summary || '')}</textarea></label>
    <div class="aia-edit-grid">
      <label class="aia-field"><span>Payment</span><select name="engagement_type"><option value="fixed" ${fixed ? 'selected' : ''}>Fixed price</option><option value="hourly" ${fixed ? '' : 'selected'}>Hourly</option></select></label>
      <label class="aia-field"><span>${fixed ? 'Budget from (USD)' : 'Rate from (USD/hr)'}</span><input name="budget_min" type="number" min="1" step="1" value="${esc(draft.budget_min)}"></label>
      <label class="aia-field"><span>${fixed ? 'Budget up to (USD)' : 'Rate up to (USD/hr)'}</span><input name="budget_max" type="number" min="1" step="1" value="${esc(draft.budget_max)}"></label>
      <label class="aia-field"><span>Experience</span><select name="experience_level">${Object.entries(LEVEL_LABELS).map(([key, label]) => `<option value="${key}" ${draft.experience_level === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <label class="aia-field"><span>Timeline</span><input name="duration" maxlength="60" value="${esc(draft.duration || '')}" placeholder="3 weeks"></label>
      <label class="aia-field"><span>Hours a week</span><input name="weekly_hours" type="number" min="0" max="168" value="${esc(draft.weekly_hours || '')}"></label>
      <label class="aia-field"><span>Location</span><select name="location_type">${Object.entries(LOCATION_LABELS).map(([key, label]) => `<option value="${key}" ${draft.location_type === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <label class="aia-field"><span>Only these countries <small>Two-letter codes, e.g. AU, NZ</small></span><input name="allowed_countries" value="${esc((draft.allowed_countries || []).join(', '))}"></label>
    </div>
    ${area('deliverables', 'What you’ll deliver', esc((draft.deliverables || []).map((item) => (item.detail ? `${item.item}: ${item.detail}` : item.item)).join('\n')), 'One per line, “Item: detail”')}
    ${area('responsibilities', 'What the work involves', asLines(draft.responsibilities))}
    <div class="aia-edit-grid aia-edit-grid-2">
      ${area('must_have', 'Must have', asLines(draft.must_have))}
      ${area('nice_to_have', 'Nice to have', asLines(draft.nice_to_have))}
      ${area('client_provides', 'What you’ll provide', asLines(draft.client_provides))}
      ${area('out_of_scope', 'Not included', asLines(draft.out_of_scope))}
    </div>
    ${area('screening_questions', 'Screening questions', asLines(draft.screening_questions))}
    ${area('done_means', 'Done means (whole task)', asLines(draft.done_means))}
    ${fixed ? `<fieldset class="aia-ms-edit"><legend>Milestones <small>Shares are rebalanced to add up to 100%</small></legend><div id="aia-ms-rows">${rows}</div><button type="button" class="aia-btn aia-btn-ghost" data-aia-ms-add>+ Add milestone</button></fieldset>` : ''}
    <p class="aia-alert aia-alert-error" id="aia-editor-error" role="alert" hidden></p>
    <div class="aia-card-actions"><button type="submit" class="aia-btn aia-btn-primary">Save changes</button><button type="button" class="aia-btn aia-btn-quiet" data-aia-edit-cancel>Cancel</button></div>
  </form>`;
}

function milestoneRow(step = {}, index = 0) {
  return `<div class="aia-ms-row" data-aia-ms-row><label class="aia-field"><span>Milestone ${index + 1}</span><input name="ms_title" maxlength="120" value="${esc(step.title || '')}" placeholder="What is delivered"></label><label class="aia-field"><span>Share %</span><input name="ms_share" type="number" min="1" max="100" value="${esc(step.share_percent || '')}"></label><label class="aia-field"><span>By day</span><input name="ms_day" type="number" min="1" max="365" value="${esc(step.due_in_days || '')}"></label><label class="aia-field aia-ms-done"><span>Done means <small>One per line</small></span><textarea name="ms_done" rows="3">${asLines(step.done_means)}</textarea></label><button type="button" class="aia-btn aia-btn-quiet" data-aia-ms-remove aria-label="Remove milestone ${index + 1}">Remove</button></div>`;
}

const splitLines = (value) => String(value || '').split('\n').map((item) => item.trim()).filter(Boolean);

/** Only the sections that changed, in the shape the assistant stores. */
export function editedSections(form, draft) {
  const data = new FormData(form);
  const next = {
    title: String(data.get('title') || '').trim(),
    summary: String(data.get('summary') || '').trim(),
    engagement_type: data.get('engagement_type') === 'hourly' ? 'hourly' : 'fixed',
    budget_min: Number(data.get('budget_min')) || 0,
    budget_max: Number(data.get('budget_max')) || 0,
    experience_level: String(data.get('experience_level') || draft.experience_level),
    duration: String(data.get('duration') || '').trim(),
    weekly_hours: Number(data.get('weekly_hours')) || null,
    location_type: String(data.get('location_type') || 'remote'),
    allowed_countries: String(data.get('allowed_countries') || '').split(/[\s,]+/).map((code) => code.trim().toUpperCase()).filter(Boolean),
    deliverables: splitLines(data.get('deliverables')).map((line) => { const [item, ...rest] = line.split(/:\s+/); return { item: item.trim(), detail: rest.join(': ').trim() }; }),
    responsibilities: splitLines(data.get('responsibilities')),
    must_have: splitLines(data.get('must_have')),
    nice_to_have: splitLines(data.get('nice_to_have')),
    client_provides: splitLines(data.get('client_provides')),
    out_of_scope: splitLines(data.get('out_of_scope')),
    screening_questions: splitLines(data.get('screening_questions')),
    done_means: splitLines(data.get('done_means')),
  };
  if (form.querySelector('#aia-ms-rows')) {
    next.milestones = [...form.querySelectorAll('[data-aia-ms-row]')].map((row) => ({
      title: row.querySelector('[name=ms_title]').value.trim(),
      share_percent: Number(row.querySelector('[name=ms_share]').value) || 0,
      due_in_days: Number(row.querySelector('[name=ms_day]').value) || 0,
      done_means: splitLines(row.querySelector('[name=ms_done]').value),
    })).filter((step) => step.title);
  }
  const changes = {};
  for (const [key, value] of Object.entries(next)) {
    if (JSON.stringify(value) !== JSON.stringify(draft[key] ?? (Array.isArray(value) ? [] : null))) changes[key] = value;
  }
  if ('budget_min' in changes || 'budget_max' in changes || 'engagement_type' in changes) changes.budget_estimated = false;
  return { changes, next };
}

function matchesMarkup(message, active) {
  const matches = message.payload || {};
  const candidates = orderedCandidates(matches, 6);
  if (!candidates.length) return `<p class="aia-note">No freelancers fit this task yet. Try more common skills, or <a href="/find-talent" data-aia-route="/find-talent">browse Find talent</a>.</p>`;
  const jobOpen = matches.job?.status === 'published';
  const cards = candidates.map((candidate) => {
    const name = safePublicDisplayName(candidate.display_name);
    const lenses = lensesFor(candidate.user_id, matches);
    const invited = state.invited.has(`${matches.job?.id}:${candidate.user_id}`) || candidate.invited;
    const inviteButton = !state.access.canRecruit ? '' : candidate.applied
      ? '<span class="aia-chip">Already applied</span>'
      : invited ? '<span class="aia-chip aia-chip-ok">Invited</span>'
        : `<button type="button" class="aia-btn aia-btn-primary" data-aia-invite="${esc(candidate.user_id)}" data-aia-job="${esc(matches.job?.id || '')}" data-aia-job-title="${esc(matches.job?.title || '')}" data-aia-name="${esc(name)}" ${jobOpen ? '' : 'disabled title="Invitations need a published task"'}>Invite to task</button>`;
    return `<article class="aia-person ${lenses.length ? 'aia-person-featured' : ''}">
      <header><span class="aia-avatar" aria-hidden="true">${esc(name.slice(0, 1))}</span><div><h4><a href="/find-talent/${esc(candidate.profile_slug)}" data-aia-route="/find-talent/${esc(candidate.profile_slug)}">${esc(name)}</a></h4><p>${esc(safePublicProfessionalTitle(candidate.professional_title, 'Freelancer'))}</p></div><span class="aia-score" title="Overall fit">${esc(candidate.scores?.overall ?? 0)}</span></header>
      ${lenses.map((lens) => `<p class="aia-lens aia-lens-${esc(lens.key)}"><strong>${esc(lens.label)}</strong> ${esc(lens.reason)}</p>`).join('')}
      <ul class="aia-facts">${candidateFacts(candidate).map((fact) => `<li>${esc(fact)}</li>`).join('')}</ul>
      ${candidate.matched_skills?.length ? `<p class="aia-matched">Matches: ${esc(candidate.matched_skills.join(', '))}</p>` : ''}
      <div class="aia-card-actions">${inviteButton}<button type="button" class="aia-btn aia-btn-ghost" data-aia-message="${esc(candidate.user_id)}" data-aia-name="${esc(name)}" data-aia-title="${esc(candidate.professional_title || '')}">Message</button><a class="aia-btn aia-btn-quiet" href="/find-talent/${esc(candidate.profile_slug)}" data-aia-route="/find-talent/${esc(candidate.profile_slug)}">View profile</a></div>
    </article>`;
  }).join('');
  return `<div class="aia-matches">${active && state.access.canRecruit && matches.job?.id ? `<p class="aia-note">For <a href="/app/jobs/${esc(matches.job.slug)}" data-aia-route="/app/jobs/${esc(matches.job.slug)}">${esc(matches.job.title)}</a> · scores use skills, rate, experience, track record, on-time delivery and availability.</p>` : ''}<div class="aia-people">${cards}</div></div>`;
}

function messageMarkup(message, index, messages) {
  if (message.role === 'user') return `<div class="aia-msg aia-msg-user"><div class="aia-bubble">${lines(message.content)}</div></div>`;
  if (message.kind === 'notice') return `<div class="aia-msg aia-msg-notice"><p>${lines(message.content)}${message.payload?.job_slug ? ` <a href="/app/jobs/${esc(message.payload.job_slug)}" data-aia-route="/app/jobs/${esc(message.payload.job_slug)}">View task</a>` : ''}</p></div>`;
  const laterDraft = messages.slice(index + 1).some((item) => item.kind === 'draft');
  const laterMatches = messages.slice(index + 1).some((item) => item.kind === 'matches');
  let extra = '';
  if (message.kind === 'draft' && message.payload?.draft) extra = draftCard(message.payload.draft, { active: !laterDraft, thread: state.thread, job: state.job });
  if (message.kind === 'matches') extra = matchesMarkup(message, !laterMatches);
  const text = message.kind === 'question'
    ? `<p>${lines(String(message.content).split('\n')[0])}</p><ul class="aia-questions">${(message.payload?.questions || []).map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
    : `<p>${lines(message.content)}</p>`;
  return `<div class="aia-msg aia-msg-assistant"><span class="aia-avatar aia-avatar-ai" aria-hidden="true">✦</span><div class="aia-assistant-body"><div class="aia-bubble">${text}<div class="aia-msg-foot">${badge(message.source)}</div></div>${extra}</div></div>`;
}

function chatMarkup() {
  const { messages, thread, busy, notice, error } = state;
  const body = messages.length ? messages.map((message, index) => messageMarkup(message, index, messages)).join('') : welcomeMarkup();
  const placeholder = thread?.status === 'posted' ? 'Ask for another task post, or start a new chat' : thread?.draft ? 'Change anything: “make it hourly”, “lower the budget”…' : 'Describe the work, your budget and when you need it';
  return `<section class="aia-chat" aria-label="Hiring assistant chat">
    <header class="aia-head"><div><span>Hire with AI</span><h1>${esc(thread?.title || 'Your AI hiring assistant')}</h1><p class="aia-ora-hint">Ask Ora anything about your account (⌘K / Ctrl K) <button type="button" data-aia-open-ora>Open Ora</button></p></div>${thread ? `<button type="button" class="aia-btn aia-btn-quiet" data-aia-delete>Delete chat</button>` : ''}</header>
    <div class="aia-messages" id="aia-messages" aria-live="polite">${body}${busy ? `<div class="aia-msg aia-msg-assistant"><span class="aia-avatar aia-avatar-ai" aria-hidden="true">✦</span><div class="aia-bubble aia-typing" role="status">${esc(busy)}</div></div>` : ''}</div>
    ${notice ? `<p class="aia-alert aia-alert-ok" role="status">${esc(notice)}</p>` : ''}${error ? `<p class="aia-alert aia-alert-error" role="alert">${esc(error)}</p>` : ''}
    ${state.locked ? assistantUpgradeMarkup(state.locked) : `<form class="aia-composer" id="aia-composer"><label class="sr-only" for="aia-input">Message the hiring assistant</label><textarea id="aia-input" rows="2" maxlength="3000" placeholder="${esc(placeholder)}" ${busy ? 'disabled' : ''}>${esc(state.typed || '')}</textarea><div><button type="button" class="aia-btn aia-btn-quiet" id="aia-clear" ${busy ? 'disabled' : ''}>Cancel</button><button type="submit" class="aia-btn aia-btn-primary" ${busy ? 'disabled' : ''}>Send</button></div></form>`}
    <p class="aia-fineprint">Replies marked “Ora” are written by AI; “Automatic check” replies use GoWorkora’s built-in rules. Check the draft before you post it.</p>
  </section>`;
}

function draw() {
  if (!state) return;
  const holder = state.root;
  holder.innerHTML = page(`<div class="aia-layout">${sidebarMarkup()}${chatMarkup()}</div>`);
  bind();
  const list = holder.querySelector('#aia-messages');
  if (list && state.scroll) { const toEnd = () => { list.scrollTop = list.scrollHeight; }; toEnd(); requestAnimationFrame(() => { toEnd(); if (list.scrollHeight <= list.clientHeight + 4 && state?.messages.length) list.lastElementChild?.scrollIntoView({ block: 'end' }); }); }
}

async function invoke(body) {
  const result = await state.supabase.functions.invoke('ai-hiring-assistant', { body });
  if (result.error) {
    const { message, code } = await assistantErrorDetails(result.error);
    throw Object.assign(new Error(message), { code });
  }
  return result.data;
}

/** A 402 swaps the composer for the upgrade card; anything else is an inline error. */
function showError(error) {
  if (isAssistantLockCode(error?.code)) {
    state.locked = error.code === 'ai_disabled_by_admin' ? 'admin_off' : (state.locked || 'free');
    state.error = '';
    return;
  }
  state.error = error?.message || 'The assistant could not answer right now. Try again.';
}

async function loadThread(threadId) {
  const { supabase } = state;
  const [thread, messages] = await Promise.all([
    supabase.from('ai_assistant_threads').select('*').eq('id', threadId).maybeSingle(),
    supabase.from('ai_assistant_messages').select('*').eq('thread_id', threadId).order('created_at').limit(200),
  ]);
  state.thread = thread.data || null;
  state.messages = thread.data ? messages.data || [] : [];
  state.job = null;
  if (state.thread?.job_id) {
    const job = await supabase.from('jobs').select('id,title,slug,status').eq('id', state.thread.job_id).maybeSingle();
    state.job = job.data || null;
  }
}

async function loadThreads() {
  const result = await state.supabase.from('ai_assistant_threads').select('id,title,status,updated_at,job_id').order('updated_at', { ascending: false }).limit(50);
  state.threads = result.data || [];
}

async function send(text) {
  const message = String(text || '').trim();
  if (!message || state.busy) return;
  state.typed = ''; state.error = ''; state.notice = ''; state.editing = false;
  state.messages = [...state.messages, { id: `pending-${Date.now()}`, role: 'user', kind: 'chat', content: message }];
  state.busy = 'Thinking…'; state.scroll = true; draw();
  try {
    const data = await invoke({ action: 'chat', threadId: state.thread?.id || undefined, message });
    const firstMessage = !state.thread;
    state.thread = data.thread;
    state.messages = [...state.messages.filter((item) => !String(item.id).startsWith('pending-')), ...(data.messages || [])];
    state.busy = '';
    if (firstMessage) { history.replaceState(history.state, '', assistantPath(data.thread.id)); state.threadId = data.thread.id; await loadThreads(); }
  } catch (error) {
    state.busy = ''; state.typed = message; showError(error);
    state.messages = state.messages.filter((item) => !String(item.id).startsWith('pending-'));
  }
  draw();
}

async function runMatch(jobId, { threadId = state.thread?.id } = {}) {
  state.busy = 'Finding freelancers who fit…'; state.error = ''; state.scroll = true; draw();
  try {
    const data = await invoke({ action: 'match', jobId, threadId: threadId || undefined });
    state.busy = '';
    if (!threadId) { state.onNavigate(assistantPath(data.thread.id)); return; }
    state.messages = [...state.messages, ...(data.messages || [])];
  } catch (error) { state.busy = ''; showError(error); }
  draw();
}

async function saveDraftJob(publish) {
  const { supabase, thread } = state;
  const draft = thread?.draft;
  if (!draft) return null;
  const skills = state.skills.length ? state.skills : ((await supabase.from('skills').select('id,name').eq('is_active', true)).data || []);
  state.skills = skills;
  const reuse = state.job && state.job.status === 'draft' ? state.job : null;
  const { params, skillIds } = draftToJobParams(draft, skills, { jobId: reuse?.id || null, slug: reuse?.slug || '', status: 'draft', publish });
  if (!skillIds.length) throw new Error('None of the skills matched the catalogue. Ask me to add a skill, or edit it in the full form.');
  let result = await supabase.rpc('save_client_job', params);
  let held = null;
  if (publish && result.error) {
    held = profileApprovalErrorMessage(result.error);
    if (held) result = await supabase.rpc('save_client_job', { ...params, p_publish: false });
  }
  if (result.error) throw new Error(safeMarketplaceError(result.error, 'The task could not be saved.'));
  return { job: result.data, held };
}

async function postJob(button) {
  const ok = await confirmDialog({ title: 'Post this task?', message: 'It will appear in Find work straight away. You can edit, pause or close it later from My tasks.', confirmLabel: 'Post task', cancelLabel: 'Not yet' });
  if (ok !== true) return;
  button.disabled = true; state.error = ''; state.busy = 'Posting your task…'; draw();
  try {
    const saved = await saveDraftJob(true);
    const posted = !saved.held && saved.job.status === 'published';
    const linked = await invoke({ action: 'link_job', threadId: state.thread.id, jobId: saved.job.id, posted });
    state.thread = linked.thread; state.job = linked.job;
    await loadThread(state.thread.id); await loadThreads();
    state.busy = '';
    if (!posted) { state.notice = `Saved as a draft, not posted. ${saved.held || ''}`.trim(); draw(); return; }
    state.notice = 'Task posted.';
    if (state.access.canRecruit) { await runMatch(saved.job.id); return; }
  } catch (error) { state.busy = ''; showError(error); }
  draw();
}

async function saveSections(form) {
  const errorBox = form.querySelector('#aia-editor-error');
  const { changes, next } = editedSections(form, state.thread.draft);
  const problem = next.title.length < 10 ? 'Give the task a title of at least 10 characters.'
    : !(next.budget_min > 0 && next.budget_max > 0) ? 'Enter a budget or rate above zero.'
      : next.budget_min > next.budget_max ? 'The lower budget can’t be more than the upper one.'
        : next.deliverables.length < 1 ? 'List at least one deliverable.'
          : next.allowed_countries.some((code) => !/^[A-Z]{2}$/.test(code)) ? 'Use two-letter country codes, like AU or US.' : '';
  if (problem) { errorBox.textContent = problem; errorBox.hidden = false; return; }
  if (!Object.keys(changes).length) { state.editing = false; draw(); return; }
  form.querySelectorAll('button').forEach((button) => { button.disabled = true; });
  try {
    const data = await invoke({ action: 'update_draft', threadId: state.thread.id, draft: changes });
    state.thread = data.thread;
    state.messages = [...state.messages, ...(data.messages || [])];
    state.editing = false; state.notice = 'Your changes are saved in the draft.'; state.scroll = true;
  } catch (error) {
    errorBox.textContent = error.message; errorBox.hidden = false;
    form.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    return;
  }
  draw();
}

async function editInForm(button) {
  button.disabled = true; state.error = ''; state.busy = 'Opening the task editor…'; draw();
  try {
    const saved = await saveDraftJob(false);
    await invoke({ action: 'link_job', threadId: state.thread.id, jobId: saved.job.id, posted: false });
    state.onNavigate(`/app/jobs/${encodeURIComponent(saved.job.slug)}/edit`);
  } catch (error) { state.busy = ''; showError(error); draw(); }
}

function bind() {
  const root = state.root;
  root.querySelectorAll('[data-aia-route]').forEach((link) => link.addEventListener('click', (event) => { event.preventDefault(); state.onNavigate(link.dataset.aiaRoute); }));
  const input = root.querySelector('#aia-input');
  input?.addEventListener('input', () => { state.typed = input.value; });
  input?.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(input.value); } });
  root.querySelector('#aia-composer')?.addEventListener('submit', (event) => { event.preventDefault(); void send(input.value); });
  root.querySelector('#aia-clear')?.addEventListener('click', () => { state.typed = ''; input.value = ''; input.focus(); });
  root.querySelectorAll('[data-aia-starter]').forEach((button) => button.addEventListener('click', () => { if (!input) return; input.value = button.dataset.aiaStarter; state.typed = input.value; input.focus(); }));
  root.querySelector('[data-aia-post]')?.addEventListener('click', (event) => void postJob(event.currentTarget));
  root.querySelector('[data-aia-edit]')?.addEventListener('click', (event) => void editInForm(event.currentTarget));
  root.querySelector('[data-aia-edit-sections]')?.addEventListener('click', () => { state.editing = true; state.scroll = false; draw(); root.querySelector('#aia-editor input[name=title]')?.focus(); });
  root.querySelector('[data-aia-edit-cancel]')?.addEventListener('click', () => { state.editing = false; draw(); });
  root.querySelector('[data-aia-ms-add]')?.addEventListener('click', () => {
    const rows = root.querySelector('#aia-ms-rows');
    if (rows.children.length >= 8) return;
    rows.insertAdjacentHTML('beforeend', milestoneRow({}, rows.children.length));
  });
  root.querySelector('#aia-editor')?.addEventListener('click', (event) => { const remove = event.target.closest('[data-aia-ms-remove]'); if (remove) remove.closest('[data-aia-ms-row]').remove(); });
  root.querySelector('#aia-editor')?.addEventListener('submit', (event) => { event.preventDefault(); void saveSections(event.currentTarget); });
  root.querySelectorAll('[data-aia-answer]').forEach((button) => button.addEventListener('click', () => {
    const field = root.querySelector('#aia-input');
    if (!field) return;
    field.placeholder = button.dataset.aiaAnswer; field.value = ''; state.typed = ''; field.focus();
  }));
  root.querySelector('[data-aia-open-ora]')?.addEventListener('click', (event) => window.dispatchEvent(new CustomEvent('gw:open-ora', { detail: { opener: event.currentTarget } })));
  root.querySelector('[data-aia-rematch]')?.addEventListener('click', () => state.job && void runMatch(state.job.id));
  root.querySelector('[data-aia-discard]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Discard this draft?', message: 'Nothing is posted. You can describe new work in this chat any time.', confirmLabel: 'Discard draft', cancelLabel: 'Keep draft', tone: 'danger' });
    if (ok !== true) return;
    try { await invoke({ action: 'discard', threadId: state.thread.id }); await loadThread(state.thread.id); await loadThreads(); state.notice = 'Draft discarded.'; } catch (error) { state.error = error.message; }
    draw();
  });
  root.querySelector('[data-aia-delete]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Delete this chat?', message: 'The conversation is removed for good. Tasks you posted from it stay as they are.', confirmLabel: 'Delete chat', cancelLabel: 'Keep chat', tone: 'danger' });
    if (ok !== true) return;
    const removed = await state.supabase.from('ai_assistant_threads').delete().eq('id', state.thread.id).select('id');
    if (removed.error || !removed.data?.length) { state.error = 'This chat could not be deleted. Try again.'; draw(); return; }
    state.onNavigate(assistantPath());
  });
  root.querySelector('#aia-match-form')?.addEventListener('submit', (event) => { event.preventDefault(); const jobId = root.querySelector('#aia-match-job').value; if (jobId) void runMatch(jobId, { threadId: null }); });
  root.querySelectorAll('[data-aia-invite]').forEach((button) => button.addEventListener('click', () => {
    const { aiaInvite: userId, aiaJob: jobId, aiaJobTitle: title, aiaName: name } = button.dataset;
    void openInviteDialog({ supabase: state.supabase, person: { user_id: userId, display_name: name }, jobs: [{ id: jobId, title }], onSent: (text) => { state.invited.add(`${jobId}:${userId}`); state.notice = text; draw(); } });
  }));
  root.querySelectorAll('[data-aia-message]').forEach((button) => button.addEventListener('click', () => {
    openTalentContactDialog({ supabase: state.supabase, freelancerUserId: button.dataset.aiaMessage, displayName: button.dataset.aiaName, professionalTitle: button.dataset.aiaTitle, onConversation: (id) => state.onNavigate(`/app/messages/${encodeURIComponent(id)}`) });
  }));
}

export async function mountHiringAssistant({ root, supabase, user, search = '', onNavigate }) {
  state = { root, supabase, user, onNavigate, threads: [], thread: null, threadId: threadFromSearch(search), messages: [], job: null, jobs: [], skills: [], invited: new Set(), access: { canManageJobs: false, canRecruit: false }, editing: false, busy: '', notice: '', error: '', typed: '', scroll: true, locked: '' };
  const mine = state;
  swapView(root, page('<div class="pages-account-status">Opening your hiring assistant…</div>'));
  const enabled = await syncAssistantEntryPoints(supabase);
  if (state !== mine) return;
  if (!enabled) {
    swapView(root, page(`<section class="pages-account-panel aia-off"><span>Hire with AI</span><h2>The AI hiring assistant is switched off right now</h2><p>You can still post a task with the form and search for freelancers yourself.</p><div class="pages-account-button-row"><a href="/app/jobs/new" data-aia-route="/app/jobs/new">Post a task</a><a href="/find-talent" data-aia-route="/find-talent">Find talent</a></div></section>`));
    root.querySelectorAll('[data-aia-route]').forEach((link) => link.addEventListener('click', (event) => { event.preventDefault(); onNavigate(link.dataset.aiaRoute); }));
    return;
  }
  try { state.access = await loadClientCompanyAccess(supabase, user.id); } catch { /* defaults stay read-only */ }
  const [jobs, , , entitlement] = await Promise.all([
    loadRecruitingJobs(supabase, user.id, state.access).catch(() => ({ data: [] })),
    loadThreads(),
    state.threadId ? loadThread(state.threadId) : Promise.resolve(),
    // Only picks the screen; the server checks the plan on every request.
    Promise.resolve(supabase.rpc('my_ai_entitlement')).catch(() => ({ data: null })),
  ]);
  if (state !== mine) return;
  state.jobs = jobs.data || [];
  if (entitlement?.data?.allowed === false) state.locked = String(entitlement.data.source || 'free');
  if (state.threadId && !state.thread) state.error = 'That chat could not be found. Start a new one below.';
  draw();
  const jobId = jobFromSearch(search);
  if (jobId && !state.threadId && state.access.canRecruit) void runMatch(jobId, { threadId: null });
}
