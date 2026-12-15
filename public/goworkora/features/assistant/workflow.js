// Pure helpers for the AI hiring assistant page (no DOM, so tests import them).
// The job post the assistant drafts is turned into exactly the payload the
// job editor sends to save_client_job, so posting from the chat and posting
// from the form go through the same database path and rules.
import { clientJobRpcParams, draftJobSlug, majorToMinor } from '../jobs/workflow.js?v=fl-pages-20261129';
import { AI_LOCK_CODES, BILLING_PATH, escapeHtml as esc } from '../../shared/plans.js?v=fl-pages-20261129';

export const ASSISTANT_PATH = '/app/assistant';
export const ASSISTANT_FLAG = 'ai_hiring_assistant';

export const STARTER_PROMPTS = Object.freeze([
  'I need someone to build a Shopify store for my candle business, about $2k, in 3 weeks',
  'Design a logo and brand colours for my new coffee cart, around $500',
  'A virtual assistant for 10 hours a week to manage my inbox and calendar, $15–$25 an hour',
  'Write 8 SEO blog posts about home solar for our website, up to $800',
]);

export const LENS_LABELS = Object.freeze({
  value: 'Best value for money',
  experience: 'Most experienced',
  delivery: 'Most likely to deliver',
});

export const LEVEL_LABELS = Object.freeze({ entry: 'Entry', intermediate: 'Intermediate', expert: 'Expert' });
export const AVAILABILITY_LABELS = Object.freeze({ available: 'Available now', limited: 'Limited availability', unavailable: 'Currently busy' });

/** "Ora" when Claude answered, "Automatic check" for the rule-based fallback. */
export function sourceLabel(source) {
  return source === 'ai' ? 'Ora' : 'Automatic check';
}

export function assistantPath(threadId = '') {
  return threadId ? `${ASSISTANT_PATH}?thread=${encodeURIComponent(threadId)}` : ASSISTANT_PATH;
}

export function threadFromSearch(search = '') {
  const id = new URLSearchParams(String(search || '').replace(/^\?/, '')).get('thread') || '';
  return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
}

export function jobFromSearch(search = '') {
  const id = new URLSearchParams(String(search || '').replace(/^\?/, '')).get('job') || '';
  return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
}

const dollars = (value) => `$${Math.round(Number(value) || 0).toLocaleString('en-US')}`;

export function draftBudgetLabel(draft = {}) {
  const min = Number(draft.budget_min) || 0;
  const max = Number(draft.budget_max) || min;
  const range = min === max ? dollars(max) : `${dollars(min)}–${dollars(max)}`;
  return draft.engagement_type === 'hourly' ? `${range}/hr` : `${range} fixed price`;
}

/** The job description that is posted: the brief plus the "done means" checklist. */
export function draftDescription(draft = {}) {
  const base = String(draft.description || '').trim();
  const done = (draft.done_means || []).map((item) => String(item).trim()).filter(Boolean);
  // Drafts written by the assistant already end with their own "Done means" section.
  if (!done.length || /(^|\n)\s*Done means:?\s*\n/i.test(base)) return base.slice(0, 8000);
  return `${base}\n\nDone means:\n${done.map((item) => `- ${item}`).join('\n')}`.slice(0, 8000);
}

/**
 * The save_client_job parameters for a draft. Skills are matched by name to
 * the active catalogue; location and countries come from the draft, and the
 * display options keep the editor defaults (engagement and budget shown,
 * public on publish).
 */
export function draftToJobParams(draft, skills, { jobId = null, slug = '', status = 'draft', publish = false } = {}) {
  const byName = new Map((skills || []).map((skill) => [String(skill.name).toLowerCase(), skill.id]));
  const skillIds = [...new Set((draft.skills || []).map((name) => byName.get(String(name).toLowerCase())).filter(Boolean))];
  const hourly = draft.engagement_type === 'hourly';
  const min = majorToMinor(draft.budget_min) || 0;
  const max = majorToMinor(draft.budget_max || draft.budget_min) || min;
  const questions = (draft.screening_questions || []).map((label) => String(label).trim()).filter(Boolean).slice(0, 10)
    .map((label, index) => ({ id: `assistant-q${index + 1}`, label, required: index === 0 }));
  const payload = {
    title: String(draft.title || '').trim(),
    slug: draftJobSlug(draft.title, slug, status),
    description: draftDescription(draft),
    category: draft.category,
    experience_level: draft.experience_level || 'intermediate',
    engagement_type: hourly ? 'hourly' : 'fixed',
    budget_min_minor: hourly ? null : min,
    budget_max_minor: hourly ? null : max,
    hourly_min_minor: hourly ? min : null,
    hourly_max_minor: hourly ? max : null,
    currency: 'USD',
    estimated_duration: String(draft.duration || '').trim() || null,
    weekly_hours: Number(draft.weekly_hours) > 0 ? Number(draft.weekly_hours) : null,
    location_type: ['remote', 'onsite', 'hybrid'].includes(draft.location_type) ? draft.location_type : 'remote',
    allowed_countries: [...new Set((draft.allowed_countries || []).map((code) => String(code).trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))],
    visibility: 'public',
    application_deadline: null,
    screening_questions: questions,
  };
  return { params: clientJobRpcParams({ jobId, payload, skillIds, publish }), payload, skillIds };
}

/** Plain facts for a match card, using only public profile fields. */
export function candidateFacts(candidate = {}) {
  const facts = [];
  const rate = Number(candidate.hourly_rate_minor || 0) / 100;
  if (rate) facts.push(`$${rate.toLocaleString('en-US')}/hr`);
  if (candidate.experience_level) facts.push(`${LEVEL_LABELS[candidate.experience_level] || candidate.experience_level} level`);
  const done = Number(candidate.completed_contracts || 0);
  facts.push(done ? `${Number(candidate.average_rating || 0).toFixed(1)}★ · ${done} contract${done === 1 ? '' : 's'}` : 'New to GoWorkora');
  if (candidate.skills_wanted) facts.push(`${candidate.skills_matched || 0}/${candidate.skills_wanted} skills`);
  if (candidate.on_time_rate != null) facts.push(`${Math.round(candidate.on_time_rate * 100)}% on time`);
  if (Number(candidate.verified_certifications) > 0) facts.push(`${candidate.verified_certifications} verified cert${candidate.verified_certifications === 1 ? '' : 's'}`);
  if (candidate.availability_status) facts.push(AVAILABILITY_LABELS[candidate.availability_status] || candidate.availability_status);
  return facts;
}

/** The lenses each candidate won, in display order. */
export function lensesFor(userId, matches = {}) {
  const lenses = (matches.lenses || []).filter((lens) => lens.user_id === userId).map((lens) => ({ key: lens.key, label: lens.label || LENS_LABELS[lens.key], reason: lens.reason }));
  if (matches.top_pick?.user_id === userId) lenses.unshift({ key: 'top', label: 'Top pick', reason: matches.top_pick.reason });
  return lenses;
}

/** Candidates to show: lens winners and the top pick first, then the rest by overall score. */
export function orderedCandidates(matches = {}, limit = 6) {
  const all = matches.candidates || [];
  const featured = [...new Set([matches.top_pick?.user_id, ...(matches.lenses || []).map((lens) => lens.user_id)].filter(Boolean))];
  const seen = new Set();
  const ordered = [];
  for (const id of featured) { const row = all.find((item) => item.user_id === id); if (row && !seen.has(id)) { seen.add(id); ordered.push(row); } }
  for (const row of all) { if (!seen.has(row.user_id)) { seen.add(row.user_id); ordered.push(row); } }
  return ordered.slice(0, Math.max(limit, featured.length));
}

/** Readable message from a failed edge-function call. */
export async function assistantErrorMessage(error, fallback = 'The assistant could not answer right now. Try again.') {
  return (await assistantErrorDetails(error, fallback)).message;
}

/** The server's message and error code (e.g. ai_upgrade_required on a 402). */
export async function assistantErrorDetails(error, fallback = 'The assistant could not answer right now. Try again.') {
  try {
    const body = await error?.context?.json?.();
    const code = typeof body?.error === 'string' ? body.error : '';
    if (body?.message && typeof body.message === 'string' && body.message.length < 240) return { message: body.message, code };
    return { message: fallback, code };
  } catch { /* use the fallback */ }
  return { message: fallback, code: '' };
}

export const isAssistantLockCode = (code) => AI_LOCK_CODES.includes(code);

/**
 * Shown in place of the composer when the client's plan has no AI: the form
 * still posts tasks for free. `source` is why AI is off (my_ai_entitlement).
 */
export function assistantUpgradeMarkup(source = 'free') {
  const copy = source === 'admin_off'
    ? ['The AI hiring assistant is turned off for your account', 'GoWorkora has turned off AI features for your account. You can still post a task with the form and invite freelancers yourself.']
    : source === 'team_full'
      ? ['The AI hiring assistant is part of your team’s plan', 'All of your team’s seats are in use. Ask your team’s billing admin to free a seat, choose Pro for yourself, or post a task with the form.']
      : ['The AI hiring assistant is part of GoWorkora Pro', 'Your free Pro trial has ended. Upgrade to have AI write your task posts and find freelancers, or post a task with the form, which stays free.'];
  const plans = source === 'admin_off' ? '' : `<a class="aia-btn aia-btn-primary" href="${BILLING_PATH}" data-aia-route="${BILLING_PATH}">See plans</a>`;
  return `<section class="aia-upgrade" data-aia-upgrade="${esc(source)}" aria-labelledby="aia-upgrade-title"><h2 id="aia-upgrade-title">${esc(copy[0])}</h2><p>${esc(copy[1])}</p><div class="aia-card-actions">${plans}<a class="aia-btn aia-btn-ghost" href="/app/jobs/new" data-aia-route="/app/jobs/new">Post a task with the form instead</a></div></section>`;
}
