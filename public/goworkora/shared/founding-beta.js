// Founding beta: honest copy for a marketplace that is still filling up, the
// "Tell us what you need" request and beta invite links.
//
// Nothing here invents numbers, profiles or testimonials. The database is the
// authority for every rule (submit_talent_request, founding_invite_preview and
// redeem_founding_invite in 20261125110000_founding_beta.sql); the checks
// below only give visitors faster feedback.
import { MARKETPLACE_CATEGORIES, canonicalCategory } from './categories.js';
import { taskWording } from './server-text.js?v=fl-pages-20261129';

export const TALENT_REQUEST_PATH = '/tell-us-what-you-need';
// At or below this many results a list still reads as "nearly empty".
export const FOUNDING_FEW_RESULTS = 5;

export const TALENT_REQUEST_TIMEFRAMES = Object.freeze([
  ['asap', 'As soon as possible'],
  ['within_2_weeks', 'Within 2 weeks'],
  ['within_month', 'Within a month'],
  ['flexible', 'I’m flexible'],
]);

export const TALENT_REQUEST_BUDGETS = Object.freeze([
  ['under_500', 'Under US$500'],
  ['500_2000', 'US$500 – 2,000'],
  ['2000_5000', 'US$2,000 – 5,000'],
  ['5000_15000', 'US$5,000 – 15,000'],
  ['15000_plus', 'Over US$15,000'],
  ['not_sure', 'Not sure yet'],
]);

export const TALENT_REQUEST_SOURCES = Object.freeze(['find-talent', 'find-work', 'category', 'homepage']);

const html = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

/** A known marketplace category name, or '' for anything else. */
export function foundingCategory(value) {
  const name = canonicalCategory(value);
  return MARKETPLACE_CATEGORIES.includes(name) ? name : '';
}

export function talentRequestPath({ category = '', source = '' } = {}) {
  const query = new URLSearchParams();
  const name = foundingCategory(category);
  if (name) query.set('category', name);
  if (TALENT_REQUEST_SOURCES.includes(source)) query.set('source', source);
  return `${TALENT_REQUEST_PATH}${query.size ? `?${query}` : ''}`;
}

function link(path, label, className) {
  return `<a class="${className}" href="${html(path)}" data-route="${html(path)}">${html(label)}</a>`;
}

/**
 * The founding-beta state shown instead of a bare empty list.
 * audience: 'talent' (Find Talent) or 'work' (Find Work); prefix picks the
 * feature's existing empty-state classes ('talent' or 'jobs').
 */
export function foundingStateMarkup({ audience = 'talent', role = '', category = '', prefix = 'talent' } = {}) {
  const name = foundingCategory(category);
  const inCategory = name ? ` in ${name}` : '';
  const requestPath = talentRequestPath({ category: name, source: audience === 'work' ? 'find-work' : 'find-talent' });
  const actions = [];
  if (audience === 'talent') {
    if (role === 'client') actions.push('<a class="btn btn-dark" href="#jobs/new">Post a task</a>');
    else if (!role) actions.push(link(requestPath, 'Tell us what you need', 'btn btn-dark'));
    if (!role) actions.push(link('/signup/freelancer', 'Apply as a founding freelancer', 'btn btn-outline'));
    if (role === 'client' || role === 'admin') actions.push(link(requestPath, 'Tell us what you need', 'btn btn-outline'));
  } else {
    if (role === 'freelancer') actions.push('<a class="btn btn-dark" href="#dashboard/freelancer">Polish your profile</a>');
    else if (role === 'client') actions.push('<a class="btn btn-dark" href="#jobs/new">Post a task</a>');
    else if (!role) actions.push(link('/signup/freelancer', 'Apply as a founding freelancer', 'btn btn-dark'));
    if (!role) actions.push(link(requestPath, 'Hiring? Tell us what you need', 'btn btn-outline'));
  }
  const title = audience === 'talent'
    ? `GoWorkora is in its founding beta — we’re hand-picking the first professionals${inCategory}.`
    : `GoWorkora is in its founding beta — the first tasks${inCategory} are still to come.`;
  const body = audience === 'talent'
    ? 'Profiles appear here only after a real professional joins and passes review, so this list starts small. Tell us what you need and the GoWorkora team will reply by email, or post a task so it is ready for the first approved professionals.'
    : 'Tasks appear here only when a real client publishes one, so this board starts small. Apply as a founding freelancer and your reviewed profile will be ready when work is posted.';
  return `<div class="${prefix}-empty ${prefix}-launch-empty founding-state" data-founding-state="${audience}"><span class="${prefix}-empty-kicker">Founding beta</span><h2>${html(title)}</h2><p>${html(body)}</p>${actions.length ? `<div class="${prefix}-empty-actions">${actions.join('')}</div>` : ''}</div>`;
}

/** One-line note under a short list, so a handful of results reads honestly. */
export function foundingNoteMarkup({ audience = 'talent', role = '', category = '' } = {}) {
  const requestPath = talentRequestPath({ category, source: audience === 'work' ? 'find-work' : 'find-talent' });
  const text = audience === 'talent'
    ? 'GoWorkora is in its founding beta, so only a few reviewed professionals are listed so far.'
    : 'GoWorkora is in its founding beta, so only a few tasks are open so far.';
  const action = audience === 'talent'
    ? (role === 'freelancer' ? '' : link(requestPath, 'Tell us what you need', 'founding-note-link'))
    : (role ? '' : link('/signup/freelancer', 'Apply as a founding freelancer', 'founding-note-link'));
  return `<p class="founding-note" role="note"><span>${html(text)}</span>${action}</p>`;
}

/** Mirrors submit_talent_request so most mistakes are caught before sending. */
export function validateTalentRequest(input = {}) {
  const errors = {};
  const name = String(input.name ?? '').trim();
  const email = String(input.email ?? '').trim().toLowerCase();
  const need = String(input.need ?? '').trim();
  if (name.length < 2 || name.length > 120) errors.name = 'Enter your name (2 to 120 characters).';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) errors.email = 'Enter a valid email address.';
  if (need.length < 20) errors.need = 'Describe what you need in at least 20 characters.';
  else if (need.length > 2000) errors.need = 'Keep the description under 2,000 characters.';
  if (!TALENT_REQUEST_TIMEFRAMES.some(([value]) => value === input.timeframe)) errors.timeframe = 'Choose when you need the work to start.';
  if (input.budget && !TALENT_REQUEST_BUDGETS.some(([value]) => value === input.budget)) errors.budget = 'Choose a budget range from the list.';
  if (input.category && !foundingCategory(input.category)) errors.category = 'Choose a category from the list.';
  return errors;
}

export function talentRequestRpcArgs(input = {}) {
  return {
    p_full_name: String(input.name ?? '').trim(),
    p_email: String(input.email ?? '').trim(),
    p_need: String(input.need ?? '').trim(),
    p_timeframe: input.timeframe || '',
    p_category: foundingCategory(input.category) || null,
    p_budget_range: input.budget || null,
    p_source: TALENT_REQUEST_SOURCES.includes(input.source) ? input.source : null,
    p_website: input.website || null,
  };
}

/** Database messages for validation and limits are written for visitors. */
export function talentRequestErrorMessage(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').trim();
  if ((code === '22023' || code === 'P0001') && message && message.length <= 200 && !/[<>]/.test(message)) return taskWording(message);
  return 'Your request could not be sent. Check your connection and try again, or use the contact page.';
}

// Beta invites ---------------------------------------------------------------

export const BETA_INVITE_STORAGE_KEY = 'goworkora.betaInvite';

export function normalizeInviteCode(value) {
  const code = String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{6,32}$/.test(code) ? code : '';
}

export function inviteCodeFromSearch(search = '') {
  return normalizeInviteCode(new URLSearchParams(String(search || '').replace(/^\?/, '')).get('invite'));
}

export function readStoredInvite(storage) {
  try {
    const value = JSON.parse(storage?.getItem(BETA_INVITE_STORAGE_KEY) || 'null');
    const code = normalizeInviteCode(value?.code);
    if (!code) return null;
    const status = ['valid', 'expired', 'used_up', 'unknown'].includes(value.status) ? value.status : '';
    const role = value.role === 'client' || value.role === 'freelancer' ? value.role : '';
    return { code, status, role };
  } catch {
    return null;
  }
}

export function writeStoredInvite(storage, invite) {
  try {
    if (!invite?.code) storage?.removeItem(BETA_INVITE_STORAGE_KEY);
    else storage?.setItem(BETA_INVITE_STORAGE_KEY, JSON.stringify({ code: invite.code, status: invite.status || '', role: invite.role || '' }));
  } catch {
    // Storage can be unavailable (private windows); the invite is optional.
  }
}

/** Redemption answers after which the stored code is no longer needed. */
export function inviteRedemptionSettled(status) {
  return ['redeemed', 'already_redeemed', 'not_new_account', 'unknown', 'expired', 'used_up'].includes(status);
}

/** The banner in the sign-up modal and on the account-type step. */
export function inviteBannerMarkup(invite, { inviteOnly = false } = {}) {
  if (!invite?.code) return '';
  if (invite.status === 'valid' || !invite.status) {
    const as = invite.role === 'client' ? 'a client' : invite.role === 'freelancer' ? 'a freelancer' : '';
    return `<div class="role-summary founding-invite-banner" role="status"><span>You’ve been invited to GoWorkora’s founding beta</span><small>${as ? `Your invitation is for ${as} account. ` : ''}Your profile is still reviewed before it goes live.</small></div>`;
  }
  const reason = invite.status === 'expired' ? 'This invite link has expired' : invite.status === 'used_up' ? 'This invite link has already been used' : 'This invite link isn’t active';
  const next = inviteOnly ? 'Ask the person who invited you for a new link, or enter another code.' : 'Sign-up is open, so you can still create your account.';
  return `<div class="role-summary founding-invite-banner is-muted" role="status"><span>${reason}</span><small>${next}</small></div>`;
}

/** True when a stored invite was confirmed as usable. */
export function inviteIsUsable(invite) {
  return Boolean(invite?.code && invite.status === 'valid');
}

/** The sign-up step while new accounts are by invitation only. */
export function inviteOnlyMarkup({ message, invite, busy = false, error = '', waitlist = {} }) {
  const waitlistBlock = waitlist.joined === true
    ? `<div class="invite-only-joined" role="status"><strong>You’re on the list</strong><p>Thanks — we’ll email ${html(waitlist.email || 'you')} as soon as a spot opens.</p></div>`
    : `<form id="waitlist-form" class="invite-only-waitlist" novalidate>
      <span class="invite-only-label">Join the waitlist</span>
      <label class="invite-only-sr" for="waitlist-email">Email address</label>
      <input id="waitlist-email" name="email" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com" value="${html(waitlist.email || '')}" required>
      <fieldset class="invite-only-roles"><legend class="invite-only-sr">I want to</legend>
        <label><input type="radio" name="role" value="client" ${waitlist.role === 'freelancer' ? '' : 'checked'}> Hire talent</label>
        <label><input type="radio" name="role" value="freelancer" ${waitlist.role === 'freelancer' ? 'checked' : ''}> Find work</label>
      </fieldset>
      <div class="invite-only-trap" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
      ${waitlist.error ? `<p class="auth-error" role="alert">${html(waitlist.error)}</p>` : ''}
      <button class="btn btn-dark" type="submit" ${waitlist.busy ? 'disabled' : ''}>${waitlist.busy ? 'Joining…' : 'Join the waitlist'}</button>
    </form>`;
  return `<span class="modal-kicker">Invitation only</span><div class="invite-only" id="invite-only">
    <h2 id="modal-title">We’re welcoming new members by invitation</h2>
    <p class="auth-intro">${html(message)}</p>
    ${waitlistBlock}
    <details class="invite-only-code" ${invite?.code || error ? 'open' : ''}>
      <summary>Have an invite or referral code?</summary>
      ${invite?.code ? inviteBannerMarkup(invite, { inviteOnly: true }) : ''}
      <form id="invite-code-form" novalidate>
        <label class="invite-only-sr" for="invite-code">Invite or referral code</label>
        <input id="invite-code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" value="${html(invite?.status && invite.status !== 'valid' ? '' : invite?.code || '')}" placeholder="e.g. 6MYVNCPM8X">
        ${error ? `<p class="auth-error" role="alert">${html(error)}</p>` : ''}
        <button class="btn btn-dark invite-only-secondary" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : 'Use invite code'}</button>
      </form>
    </details>
    <button class="auth-alt" type="button" id="invite-only-login">Already a member? Log in</button>
  </div>`;
}
