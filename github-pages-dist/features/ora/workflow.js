// Ask Ora: pure helpers for the client's private account assistant (no DOM,
// so tests import them). Covers the keyboard shortcut, the page context sent
// with each question, safe text formatting and the markup for every card the
// ask-ora Edge Function can return. Everything that reaches the page is
// escaped here; links are limited to in-app paths.
import { AI_LOCK_CODES, BILLING_PATH, ORA_LIMIT_CODE, oraLockCopy, trialNote } from '../../shared/plans.js?v=fl-pages-20261129';

export const ORA_MAX_MESSAGE = 2000;
export const ORA_PRIVACY_NOTE = 'Private to your account. Ora only sees your own GoWorkora data.';

export const ORA_SUGGESTIONS = Object.freeze([
  'What needs my attention?',
  'Top applicant for my latest task',
  'How much did I spend this month?',
  'Create a task',
  'Show my open tasks',
  'Unread messages',
]);

/** The empty chat's suggestion cards: a prompt and a one-line hint. */
export const ORA_STARTERS = Object.freeze([
  { label: 'What needs my attention?', hint: 'Funding, reviews and messages waiting on you' },
  { label: 'Top applicants for my latest task', hint: 'Ranked, with the reasons' },
  { label: 'How much did I spend this month?', hint: 'And who it went to' },
  { label: 'How do fees work?', hint: 'Fees, escrow and payouts, explained' },
]);
/** The character counter only appears this close to the limit. */
export const ORA_COUNT_NEAR = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
const esc = escapeHtml;

/* Keyboard shortcut ------------------------------------------------------ */

/** True on macOS and iOS, where the shortcut is ⌘K instead of Ctrl K. */
export function isMacPlatform(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(String(platform));
}

export function shortcutLabel(isMac) {
  return isMac ? '⌘K' : 'Ctrl K';
}

/** Readable name for screen readers and tooltips. */
export function shortcutSpoken(isMac) {
  return isMac ? 'Command K' : 'Control K';
}

/**
 * Cmd+K on a Mac, Ctrl+K everywhere else. Shift and Alt variants are left
 * alone so other shortcuts keep working; it fires inside inputs on purpose.
 */
export function isOraShortcut(event, isMac) {
  if (!event || event.isComposing) return false;
  const key = String(event.key || '').toLowerCase();
  if (key !== 'k' && event.code !== 'KeyK') return false;
  if (event.altKey || event.shiftKey) return false;
  return isMac ? Boolean(event.metaKey) && !event.ctrlKey : Boolean(event.ctrlKey) && !event.metaKey;
}

/* Page context ------------------------------------------------------------ */

/**
 * The task or contract the client is looking at, read from the app path.
 * Task pages use the task's slug in the URL (/app/jobs/<slug>); a UUID is sent
 * as taskId, anything else as taskSlug so the server can look it up.
 */
export function oraContextFromPath(path = '') {
  const pathname = String(path || '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  const context = { path: pathname };
  const task = pathname.match(/^\/app\/(?:jobs|tasks)\/([^/]+)(?:\/(?:proposals|applications|edit|preview))?$/);
  if (task && !['new', 'saved'].includes(task[1])) {
    const ref = decodeURIComponent(task[1]);
    if (UUID.test(ref)) context.taskId = ref; else if (/^[a-z0-9][a-z0-9-]{0,180}$/i.test(ref)) context.taskSlug = ref;
  }
  const contract = pathname.match(/^\/app\/contracts\/([^/]+)/);
  if (contract && UUID.test(contract[1])) context.contractId = contract[1];
  return context;
}

/** Suggestion chips for the empty chat, with page-specific ones first. */
export function oraSuggestions(context = {}) {
  const extra = [];
  if (context.taskId || context.taskSlug) extra.push('Top applicant for this task');
  if (context.contractId) extra.push('Status of this contract');
  return [...extra, ...ORA_SUGGESTIONS];
}

/** Four starter cards for the empty chat; the page the client is on swaps in a specific one. */
export function oraStarters(context = {}) {
  const list = [...ORA_STARTERS];
  if (context.taskId || context.taskSlug) list[1] = { label: 'Top applicants for this task', hint: 'Ranked, with the reasons' };
  if (context.contractId) list[0] = { label: 'Status of this contract', hint: 'Milestones, money and what’s next' };
  return list;
}

/** "Good morning, Rayyan" by the client's local time; no name, no comma. */
export function oraGreeting(name = '', date = new Date()) {
  const hour = date.getHours();
  const part = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  return first && !first.includes('@') ? `${part}, ${first}` : part;
}

/** Whether the character counter should show (only near the limit). */
export function oraCountVisible(length) {
  return Number(length || 0) >= ORA_MAX_MESSAGE - ORA_COUNT_NEAR;
}

/* Text ---------------------------------------------------------------------- */

/* Markdown --------------------------------------------------------------- */
// A small, safe Markdown subset for Ora's replies: headings, bold, italic,
// lists, numbered lists, inline code, code blocks, simple tables and links to
// in-app paths. Every piece of text is escaped first; no raw HTML ever gets
// through, and a link that is not an in-app path is shown as plain text.

function emphasis(escaped) {
  return escaped
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[\s(“"'])\*([^*\s][^*\n]*?)\*(?=[\s.,!?:;)”"']|$)/g, '$1<em>$2</em>')
    .replace(/(^|[\s(“"'])_([^_\s][^_\n]*?)_(?=[\s.,!?:;)”"']|$)/g, '$1<em>$2</em>');
}

// [label](href); the label may hold one level of brackets ("[Fund [Phase A]](/app/…)").
const MARKDOWN_LINK = /\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\(([^)\s]+)\)/g;

function inlineMarkdown(text) {
  return String(text ?? '').split(/(`[^`\n]+`)/g).map((part) => {
    if (/^`[^`\n]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    // Only in-app paths become links; anything else keeps just its label.
    let html = '';
    let from = 0;
    for (const match of part.matchAll(MARKDOWN_LINK)) {
      html += emphasis(esc(part.slice(from, match.index)));
      const path = safeAppPath(match[2]);
      const label = emphasis(esc(match[1]));
      html += path ? `<a class="ora-link" href="${esc(path)}" data-ora-route="${esc(path)}">${label}</a>` : label;
      from = match.index + match[0].length;
    }
    return html + emphasis(esc(part.slice(from)));
  }).join('');
}

const tableCells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
const isTableRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/**
 * Ora's reply text as safe HTML. Paragraph lines keep their breaks; "- ",
 * "* " and "• " make bullets, "1." / "1)" numbered lists.
 */
export function renderMarkdown(text = '') {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [];
  let list = null;
  const flushParagraph = () => { if (paragraph.length) blocks.push(`<p>${paragraph.map(inlineMarkdown).join('<br>')}</p>`); paragraph = []; };
  const flushList = () => { if (list) blocks.push(`<${list.tag}>${list.items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join('')}</${list.tag}>`); list = null; };
  const flush = () => { flushParagraph(); flushList(); };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimEnd();
    const fence = line.match(/^\s*```\s*([\w+-]*)\s*$/);
    if (fence) {
      flush();
      const code = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) { code.push(lines[index]); index += 1; }
      blocks.push(`<pre class="ora-code"><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^\s*(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (heading) { flush(); const level = Math.min(6, heading[1].length + 2); blocks.push(`<h${level} class="ora-h">${inlineMarkdown(heading[2])}</h${level}>`); continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < lines.length && isTableRule(lines[index + 1])) {
      flush();
      const head = tableCells(line);
      const rows = [];
      index += 2;
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) { rows.push(tableCells(lines[index])); index += 1; }
      index -= 1;
      blocks.push(`<div class="ora-table-wrap"><table class="ora-table"><thead><tr>${head.map((cell) => `<th>${inlineMarkdown(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${head.map((_, column) => `<td>${inlineMarkdown(row[column] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const bullet = line.match(/^\s*(?:[-•*])\s+(.*)$/);
    const numbered = line.match(/^\s*\d{1,2}[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushParagraph();
      const tag = bullet ? 'ul' : 'ol';
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push((bullet || numbered)[1]);
    } else if (!line.trim()) {
      flush();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flush();
  return blocks.join('');
}

/** Kept for callers of the earlier name: the same safe renderer. */
export const formatOraText = renderMarkdown;

/** Reply text without Markdown marks, for Copy. */
export function plainOraText(text = '') {
  return String(text ?? '')
    .replace(/```[\w+-]*\n?/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(MARKDOWN_LINK, '$1')
    .replace(/^\s*#{1,4}\s+/gm, '')
    .trim();
}

/* Streaming --------------------------------------------------------------- */

/**
 * Parses a text/event-stream from ask-ora. push() takes raw chunks as they
 * arrive (events can be split anywhere); onEvent(name, data) fires for each
 * complete event with its JSON data. Comments and unknown lines are ignored.
 */
export function createSseParser(onEvent) {
  let buffer = '';
  const dispatch = (raw) => {
    let name = 'message';
    const data = [];
    for (const line of raw.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') name = value;
      else if (field === 'data') data.push(value);
    }
    if (!data.length) return;
    let parsed;
    try { parsed = JSON.parse(data.join('\n')); } catch { return; }
    onEvent(name, parsed);
  };
  return {
    push(chunk) {
      buffer += String(chunk ?? '').replace(/\r\n?/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        dispatch(raw);
      }
    },
    flush() { if (buffer.trim()) dispatch(buffer); buffer = ''; },
  };
}

/** The message as it will be sent: trimmed and capped at the composer limit. */
export function cleanOraMessage(text = '') {
  return String(text ?? '').trim().slice(0, ORA_MAX_MESSAGE);
}

/* Links --------------------------------------------------------------------- */

/** An in-app path, or '' for anything that is not one (external, script, protocol-relative). */
export function safeAppPath(href) {
  const value = String(href ?? '').trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '';
  if (/[\u0000-\u001f]/.test(value)) return '';
  return value.slice(0, 500);
}

/** Only Stripe-hosted checkout (or this site) may receive the browser after a confirm. */
export function safeRedirectUrl(url, origin = globalThis.location?.origin || '') {
  try {
    const parsed = new URL(String(url || ''), origin || undefined);
    if (origin && parsed.origin === origin) return parsed.href;
    if (parsed.protocol === 'https:' && /(^|\.)stripe\.com$/i.test(parsed.hostname)) return parsed.href;
  } catch { /* not a URL */ }
  return '';
}

function link(href, label, className = 'ora-link') {
  const path = safeAppPath(href);
  return path ? `<a class="${className}" href="${esc(path)}" data-ora-route="${esc(path)}">${esc(label)}</a>` : '';
}

/* Numbers -------------------------------------------------------------------- */

export function formatUsd(value) {
  if (value == null || !Number.isFinite(Number(value))) return '';
  const amount = Number(value);
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const shortDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

const titleCase = (value) => String(value || '').replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase());
/** The server's readable status when it sends one ("Open"), else the raw status tidied up. */
const statusOf = (item = {}) => item.statusLabel || titleCase(item.status);

/* Cards ---------------------------------------------------------------------- */
// The vocabulary matches supabase/functions/_shared/ora.ts: money is USD in
// major units and every href is an in-app path.

export const CARD_TYPES = Object.freeze([
  'attention', 'tasks', 'task', 'applicants', 'invitations', 'contracts', 'contract', 'milestones', 'todos',
  'spending', 'breakdown', 'stats', 'results', 'transactions', 'messages', 'thread', 'reviews', 'disputes', 'freelancers', 'profile',
  'choices', 'confirm', 'draft', 'link', 'notice', 'estimate', 'message_draft',
]);

const rowsOf = (card, ...names) => {
  for (const name of names) if (Array.isArray(card?.[name])) return card[name];
  return [];
};

/** Cards the panel knows how to show, in order; unknown types are dropped. */
export function normalizeCards(cards) {
  return (Array.isArray(cards) ? cards : []).filter((card) => card && typeof card === 'object' && CARD_TYPES.includes(card.type)).slice(0, 12);
}

/** Where a confirm card stands at `now`: pending, expired, or a settled status. */
export function confirmCardState(card = {}, local = {}, now = Date.now()) {
  const settled = local.status || card.status;
  if (settled && settled !== 'pending') return { status: settled, remainingMs: 0 };
  const expires = Date.parse(card.expiresAt || card.expires_at || '');
  if (Number.isFinite(expires) && expires <= now) return { status: 'expired', remainingMs: 0 };
  return { status: 'pending', remainingMs: Number.isFinite(expires) ? expires - now : null };
}

export const CONFIRM_STATUS_TEXT = Object.freeze({
  done: 'Done',
  confirmed: 'Done',
  redirected: 'Opened checkout',
  cancelled: 'Cancelled',
  expired: 'Expired — ask Ora again to start over',
  failed: 'Did not go through',
  settled: 'Already handled',
  missing: 'No longer available',
});

/** Card status after a confirm or cancel request the server refused (by its error code). */
export function statusFromErrorCode(code) {
  return { action_expired: 'expired', action_not_pending: 'settled', action_missing: 'missing' }[code] || '';
}

/** Readable message and code from an ask-ora error body ({ error: code, message }). */
export function oraErrorFromBody(body, fallback = 'Ora could not answer right now. Try again.') {
  const message = typeof body?.message === 'string' && body.message.trim() && body.message.length < 240 ? body.message : fallback;
  return { message, code: typeof body?.error === 'string' ? body.error : '' };
}

/** True when a send was refused because the client's plan has no AI (HTTP 402). */
export const isOraLockCode = (code) => AI_LOCK_CODES.includes(code);
/** True when this month's Ora allowance is used up (HTTP 429). */
export const isOraLimitCode = (code) => code === ORA_LIMIT_CODE;

/**
 * The upgrade screen shown instead of the chat when the client's plan has no
 * AI. The wording follows why (trial ended, turned off by an administrator,
 * team seats full). History stays reachable from the header so chats can
 * still be deleted.
 */
export function oraLockMarkup(source, mark = '') {
  const copy = oraLockCopy(source);
  const primary = copy.action === 'support'
    ? '<a class="ora-btn ora-btn-primary" href="/app/support" data-ora-leave="/app/support">Contact support</a>'
    : `<a class="ora-btn ora-btn-primary" href="${BILLING_PATH}" data-ora-leave="${BILLING_PATH}">See plans</a>`;
  return `<div class="ora-lock" data-ora-lock="${esc(source || 'free')}" role="region" aria-labelledby="ora-lock-title">${mark ? `<span class="ora-empty-mark">${mark}</span>` : ''}<h3 id="ora-lock-title">${esc(copy.heading)}</h3><p>${esc(copy.body)}</p><div class="ora-actions"><button type="button" class="ora-btn ora-btn-ghost" data-ora-not-now>Not now</button>${primary}</div><p class="ora-muted ora-lock-note">Your past chats stay under Your chats, where you can delete them.</p></div>`;
}

/** "Pro trial · N days left" under the greeting while the trial runs. */
export function oraTrialMarkup(entitlement) {
  const note = trialNote(entitlement);
  return note ? `<p class="ora-trial">${esc(note)}</p>` : '';
}

/** The assistant message from a confirm or cancel reply (the server sends the stored message object). */
export function replyMessage(data = {}) {
  const message = data?.message;
  if (message && typeof message === 'object') return { id: message.id, role: 'assistant', content: String(message.content || ''), cards: normalizeCards(message.cards?.length ? message.cards : data.cards), source: message.source };
  return { id: '', role: 'assistant', content: typeof message === 'string' ? message : '', cards: normalizeCards(data?.cards), source: 'rules' };
}

const plural = (count, word) => `${count} ${word}${Number(count) === 1 ? '' : 's'}`;
const pct = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? '' : `${Math.round(Number(value) <= 1 ? Number(value) * 100 : Number(value))}%`);
const usdOrLabel = (value) => (typeof value === 'string' ? value : formatUsd(value));
const stars = (rating, contracts) => (Number(contracts) ? `${Number(rating || 0).toFixed(1)}★ · ${plural(contracts, 'contract')}` : 'New to GoWorkora');

function cardShell(type, title, inner, footer = '') {
  return `<article class="ora-card ora-card-${type}">${title ? `<h4 class="ora-card-title">${esc(title)}</h4>` : ''}${inner}${footer}</article>`;
}

function facts(items) {
  const list = items.filter((item) => item != null && item !== '');
  return list.length ? `<ul class="ora-facts">${list.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : '';
}

const named = (href, label) => link(href, label) || `<span>${esc(label)}</span>`;
const more = (href, label, className = 'ora-more') => link(href, label, className);
const empty = (text) => `<p class="ora-muted">${esc(text)}</p>`;

function rowList(rows, row, emptyText, tag = 'ul') {
  return rows.length ? `<${tag} class="ora-rows">${rows.map(row).join('')}</${tag}>` : empty(emptyText);
}

/** A list row: title (linked when possible), a muted detail line, and an optional amount on the right. */
function row({ href, title, detail = '', side = '', tone = '' }) {
  return `<li class="ora-row"${tone ? ` data-tone="${esc(tone)}"` : ''}><div class="ora-row-main">${named(href, title || 'Open')}${detail ? `<small>${esc(detail)}</small>` : ''}</div>${side}</li>`;
}
const amountSide = (value) => (value == null || value === '' ? '' : `<strong class="ora-amount">${esc(usdOrLabel(value))}</strong>`);
const join = (...parts) => parts.filter((part) => part != null && part !== '').join(' · ');

function applicantRow(person = {}, index = 0) {
  const bid = person.amountLabel || (person.amount != null ? formatUsd(person.amount) : '');
  const detail = [
    bid ? `${bid} bid` : '',
    person.rate != null && person.rate !== '' ? `${usdOrLabel(person.rate)}/hr rate` : '',
    stars(person.rating, person.contracts),
    pct(person.onTime) ? `${pct(person.onTime)} on time` : '',
    person.status && !['submitted', 'pending'].includes(person.status) ? titleCase(person.status) : '',
  ];
  const links = [more(person.href, 'View proposal', 'ora-btn ora-btn-ghost'), more(person.profileHref, 'Profile', 'ora-btn ora-btn-quiet')].filter(Boolean).join('');
  return `<li class="ora-person"><header><span class="ora-rank" aria-label="Rank ${index + 1}">${index + 1}</span><div><strong>${esc(person.name || 'Freelancer')}</strong>${person.headline ? `<small>${esc(person.headline)}</small>` : ''}</div>${person.score != null && Number.isFinite(Number(person.score)) ? `<span class="ora-score" title="Match score">${esc(Math.round(Number(person.score)))}</span>` : ''}</header>${facts(detail)}${person.reason ? `<p class="ora-reason">${esc(person.reason)}</p>` : ''}${links ? `<div class="ora-actions">${links}</div>` : ''}</li>`;
}

/**
 * HTML for one card. `local` carries the panel's own state for confirm
 * cards (status, busy, error, outcome); `now` drives the expiry countdown.
 */
export function cardMarkup(card = {}, { local = {}, now = Date.now() } = {}) {
  switch (card.type) {
    case 'attention':
      return cardShell('attention', card.title || 'Needs your attention', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: item.label || item.title, detail: item.detail, tone: item.kind }), 'Nothing needs you right now.'));
    case 'tasks':
      return cardShell('tasks', card.title || 'Your tasks', rowList(rowsOf(card, 'items'), (task) => row({
        href: task.href,
        title: task.title || 'Task',
        detail: join(statusOf(task), task.proposals != null ? plural(task.proposals, 'proposal') : '', task.updatedAt ? `Updated ${shortDate(task.updatedAt)}` : ''),
      }), 'No tasks to show.'), more('/app/jobs', 'Open My tasks'));
    case 'task': {
      const detail = [statusOf(card), card.budget != null && card.budget !== '' ? usdOrLabel(card.budget) : '', card.proposals != null ? plural(card.proposals, 'proposal') : '', card.shortlisted ? `${card.shortlisted} shortlisted` : '', card.invitations ? plural(card.invitations, 'invitation') : '', card.publishedAt ? `Posted ${shortDate(card.publishedAt)}` : ''];
      const links = [more(card.href, 'Open task', 'ora-btn ora-btn-ghost'), more(card.proposalsHref, 'See proposals', 'ora-btn ora-btn-ghost'), more(card.editHref, 'Edit', 'ora-btn ora-btn-quiet')].filter(Boolean).join('');
      return cardShell('task', card.title || 'Task', facts(detail), links ? `<div class="ora-actions">${links}</div>` : '');
    }
    case 'applicants': {
      const rows = rowsOf(card, 'items');
      const heading = card.task?.title ? `Applicants for ${card.task.title}` : 'Top applicants';
      return cardShell('applicants', card.title || heading, `${card.modeLabel ? `<p class="ora-mode ora-mode-head">${esc(card.modeLabel)}</p>` : ''}${rows.length ? `<ol class="ora-people">${rows.map(applicantRow).join('')}</ol>` : empty('No applicants yet.')}`, more(card.task?.href ? `${card.task.href.replace(/\/$/, '')}/proposals` : '', 'See all proposals'));
    }
    case 'invitations':
      return cardShell('invitations', card.title || 'Invitations', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: join(item.freelancer, item.task) || 'Invitation', detail: join(statusOf(item), item.sentAt ? `Sent ${shortDate(item.sentAt)}` : '') }), 'No invitations.'));
    case 'contracts':
      return cardShell('contracts', card.title || 'Your contracts', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: item.title || 'Contract', detail: join(item.freelancer, statusOf(item)), side: amountSide(item.value) }), 'No contracts to show.'), more('/app/contracts', 'Open contracts'));
    case 'contract': {
      const hourly = card.contractType === 'hourly';
      const rows = [
        ['Status', statusOf(card)],
        ['Freelancer', card.freelancer],
        [hourly ? 'Rate' : 'Value', hourly && card.hourlyRate != null ? `${usdOrLabel(card.hourlyRate)}/hr` : card.value != null ? usdOrLabel(card.value) : ''],
        ['Hours this week', hourly && card.hoursThisWeek != null ? String(card.hoursThisWeek) : ''],
        ['Funded', card.funded != null ? usdOrLabel(card.funded) : ''],
        ['Paid out', card.released != null ? usdOrLabel(card.released) : ''],
      ].filter(([, value]) => value);
      return cardShell('contract', card.title || 'Contract', `<dl class="ora-dl">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`, more(card.href, 'Open contract'));
    }
    case 'milestones':
      return cardShell('milestones', card.title || 'Milestones', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: item.title || 'Milestone', detail: join(statusOf(item), item.due ? `Due ${shortDate(item.due)}` : '', item.contract), side: amountSide(item.amount) }), 'No milestones yet.', 'ol'), more(card.contractId ? `/app/contracts/${encodeURIComponent(card.contractId)}` : '', 'Open contract'));
    case 'todos':
      return cardShell('todos', card.title || 'To-dos', rowList(rowsOf(card, 'items'), (item) => row({ title: item.title || 'To-do', detail: join(statusOf(item), item.milestone ? `Milestone: ${item.milestone}` : '') }), 'No to-dos on the work board.'), more(card.contractId ? `/app/contracts/${encodeURIComponent(card.contractId)}` : '', 'Open the work board'));
    case 'spending': {
      const totals = card.totals || {};
      const period = card.period?.label || (typeof card.period === 'string' ? card.period : '');
      const lines = [['Funded', totals.funded], ['Paid out to freelancers', totals.released], ['Refunded', totals.refunded], ['Fees', totals.fees]].filter(([, value]) => value != null && Number(value) !== 0);
      // "this month vs last month": the other period's net spend as its own row.
      if (card.compare && card.compare.period?.label) lines.push([`Net spend ${card.compare.period.label}`, card.compare.net ?? 0]);
      const measures = { funded: 'Funded', released: 'Paid out', refunded: 'Refunded', fees: 'Fees' };
      const measure = measures[card.measure] ? card.measure : 'net';
      const net = measure === 'net' ? (totals.net ?? totals.funded ?? 0) : (totals[measure] ?? 0);
      const task = card.task && typeof card.task === 'object' ? card.task.title : card.task;
      return cardShell('spending', card.title || 'Spending', `<div class="ora-total"><strong>${esc(formatUsd(net))}</strong><span>${esc(join(measures[measure] || 'Net spend', period, task, card.freelancer))}</span></div>${card.dates ? `<p class="ora-dates">${esc(card.dates)}</p>` : ''}${lines.length ? `<ul class="ora-rows">${lines.map(([label, value]) => row({ title: label, side: amountSide(value) })).join('')}</ul>` : ''}`, more('/app/reports/transactions', 'Open reports'));
    }
    case 'breakdown': {
      const rows = rowsOf(card, 'rows');
      const top = Math.max(0, ...rows.map((item) => Number(item.amount) || 0));
      const bars = rows.length ? `<ul class="ora-bars">${rows.map((item) => {
        const amount = Number(item.amount) || 0;
        const width = top > 0 ? Math.max(amount > 0 ? 2 : 0, Math.round(amount / top * 100)) : 0;
        return `<li><span class="ora-bar-label">${named(item.href, item.label || '')}</span><span class="ora-bar-track" aria-hidden="true"><span class="ora-bar-fill" style="width:${width}%"></span></span><strong class="ora-amount">${esc(formatUsd(amount))}</strong></li>`;
      }).join('')}</ul>` : '<p class="ora-muted">Nothing spent in this period.</p>';
      return cardShell('breakdown', card.title || 'Spending breakdown', `<div class="ora-total"><strong>${esc(formatUsd(card.total || 0))}</strong><span>${esc(join('Net spend', card.period?.label))}</span></div>${card.dates ? `<p class="ora-dates">${esc(card.dates)}</p>` : ''}${bars}`, more('/app/reports/transactions', 'Open reports'));
    }
    case 'results': {
      const kinds = { task: 'Task', contract: 'Contract', milestone: 'Milestone', freelancer: 'Freelancer', conversation: 'Conversation', note: 'Saved note', help: 'Help' };
      return cardShell('results', card.title || 'Found in your account', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: item.title || 'Result', detail: join(kinds[item.kind] || '', item.detail) }), 'Nothing found.'));
    }
    case 'stats': {
      const items = rowsOf(card, 'items');
      const tiles = items.map((item) => {
        const value = Number(item.value) || 0;
        const before = item.before == null ? null : Number(item.before) || 0;
        const delta = before == null || before === value ? '' : `<small class="ora-delta ${value > before ? 'is-up' : 'is-down'}">${value > before ? '▲' : '▼'} ${esc(Math.abs(value - before))}</small>`;
        const inner = `<strong>${esc(value)}</strong><span>${esc(item.label || '')}</span>${delta}`;
        const path = safeAppPath(item.href);
        return `<li class="ora-stat">${path ? `<a href="${esc(path)}" data-ora-route="${esc(path)}">${inner}</a>` : `<div>${inner}</div>`}</li>`;
      }).join('');
      const vs = card.compareLabel ? `<p class="ora-dates">Arrows compare with ${esc(String(card.compareLabel).replace(/^in /, ''))}</p>` : '';
      return cardShell('stats', card.title || 'Activity', `${card.dates ? `<p class="ora-dates">${esc(card.dates)}</p>` : ''}<ul class="ora-stats">${tiles}</ul>${vs}${Number(card.net) > 0 ? `<p class="ora-muted">Net spend ${esc(formatUsd(card.net))}</p>` : ''}`);
    }
    case 'transactions':
      return cardShell('transactions', card.title || 'Transactions', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: join(titleCase(item.kind) || 'Payment', item.contract), detail: join(shortDate(item.date), statusOf(item), item.fee ? `Fee ${usdOrLabel(item.fee)}` : ''), side: amountSide(item.amount) }), 'No transactions in this period.'), more('/app/reports/transactions', 'All transactions'));
    case 'messages':
      return cardShell('messages', card.title || 'Messages', rowList(rowsOf(card, 'items'), (item) => {
        const unread = Number(item.unread || 0);
        return `<li class="ora-row"><div class="ora-row-main">${named(item.href, item.name || 'Conversation')}${item.preview ? `<small class="ora-clamp">${esc(item.preview)}</small>` : ''}</div><span class="ora-row-side">${unread ? `<b class="ora-badge" aria-label="${esc(plural(unread, 'unread message'))}">${esc(unread)}</b>` : ''}<small>${esc(shortDate(item.at))}</small></span></li>`;
      }, 'You are all caught up.'), more('/app/messages', 'Open messages'));
    case 'thread':
      return cardShell('thread', card.name ? `Conversation with ${card.name}` : 'Conversation', rowList(rowsOf(card, 'items'), (item) => `<li class="ora-row ora-thread-row"><div class="ora-row-main"><span>${esc(item.from || '')}</span><small>${esc(item.body || '')}</small></div><span class="ora-row-side"><small>${esc(shortDate(item.at))}</small></span></li>`, 'No messages yet.'), more(card.href, 'Open conversation'));
    case 'reviews':
      return cardShell('reviews', card.title || 'Reviews', rowList(rowsOf(card, 'items'), (item) => row({ title: join(item.rating ? `${Number(item.rating).toFixed(1)}★` : '', item.title || item.contract || 'Review'), detail: join(item.body, item.direction === 'given' ? 'You wrote this' : item.direction === 'received' ? 'About you' : '', statusOf(item), shortDate(item.at)) }), 'No reviews yet.'));
    case 'disputes':
      return cardShell('disputes', card.title || 'Disputes and change requests', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: item.title || (item.kind === 'change_request' ? 'Change request' : 'Dispute'), detail: join(item.kind === 'change_request' ? 'Change request' : 'Dispute', statusOf(item), item.contract), side: amountSide(item.amount) }), 'Nothing open.'));
    case 'freelancers':
      return cardShell('freelancers', card.title || 'Freelancers', rowList(rowsOf(card, 'items'), (item) => row({ href: item.href, title: item.name || 'Freelancer', detail: join(item.headline, item.rate != null && item.rate !== '' ? `${usdOrLabel(item.rate)}/hr` : '', stars(item.rating, item.contracts)) }), 'No freelancers found.'), more('/find-talent', 'Find talent'));
    case 'profile': {
      const detail = [card.rate != null && card.rate !== '' ? `${usdOrLabel(card.rate)}/hr` : '', stars(card.rating, card.contracts), card.level ? `${titleCase(card.level)} level` : '', card.availability ? titleCase(card.availability) : '', card.location, card.verified ? 'Verified' : ''];
      const skills = Array.isArray(card.skills) && card.skills.length ? `<p class="ora-muted">${esc(card.skills.slice(0, 12).join(', '))}</p>` : '';
      return cardShell('profile', card.name || 'Freelancer', `${card.headline ? `<p class="ora-muted">${esc(card.headline)}</p>` : ''}${facts(detail)}${skills}`, more(card.href, 'View profile'));
    }
    case 'choices': {
      const options = rowsOf(card, 'options', 'choices', 'items');
      // The chip shows (and the chat records) its short label; the precise request goes to Ora.
      return `<div class="ora-choices">${card.prompt || card.title ? `<p class="ora-choices-prompt">${esc(card.prompt || card.title)}</p>` : ''}<div class="ora-chips">${options.map((choice) => {
        const message = String(choice.message || choice.label || '');
        const label = String(choice.label || message);
        return message ? `<button type="button" class="ora-chip" data-ora-send="${esc(message.slice(0, 2000))}"${label !== message ? ` data-ora-display="${esc(label.slice(0, 200))}"` : ''}>${esc(label)}</button>` : '';
      }).join('')}</div></div>`;
    }
    case 'estimate': {
      const unit = card.engagement === 'hourly' ? '/hr' : '';
      const range = (low, high) => `${formatUsd(low)}–${formatUsd(high)}${unit}`;
      const levels = rowsOf(card, 'levels').filter((item) => item && Number.isFinite(Number(item.low)) && Number.isFinite(Number(item.high)));
      const rows = levels.map((item) => `<li class="ora-row${item.level === card.level ? ' is-current' : ''}"><div class="ora-row-main"><span>${esc(titleCase(item.level))}</span></div><strong class="ora-amount">${esc(range(item.low, item.high))}</strong></li>`).join('');
      return cardShell('estimate', card.label ? `Typical price · ${card.label}` : 'Typical price', `${rows ? `<ul class="ora-rows">${rows}</ul>` : `<div class="ora-total"><strong>${esc(range(card.low, card.high))}</strong></div>`}${card.reason ? `<p class="ora-muted ora-estimate-note">${esc(card.reason)}</p>` : ''}`);
    }
    case 'message_draft': {
      const to = String(card.to || 'them');
      const first = to.split(/\s+/)[0];
      const body = String(card.body || '');
      const canSend = card.canSend === true;
      return `<article class="ora-card ora-card-message_draft" data-ora-draft data-to="${esc(to)}"><header class="ora-draft-head"><span class="ora-confirm-kicker">Draft</span><h4 class="ora-card-title">Message to ${esc(to)}</h4></header>
        <label class="ora-sr" for="ora-draft-${esc(hashKey(to + body))}">Message to ${esc(to)}</label>
        <textarea class="ora-draft-body" id="ora-draft-${esc(hashKey(to + body))}" rows="6" maxlength="1500">${esc(body)}</textarea>
        <div class="ora-actions">${canSend ? `<button type="button" class="ora-btn ora-btn-primary" data-ora-draft-send data-display="${esc(`Send the message to ${first}`)}">Send to ${esc(first)}</button>` : ''}<button type="button" class="ora-btn ora-btn-ghost" data-ora-draft-copy>Copy</button>${canSend ? '' : `<span class="ora-muted">No conversation with ${esc(first)} yet — copy it into your first message.</span>`}</div></article>`;
    }
    case 'draft': {
      const detail = [card.status ? statusOf(card) : 'Draft — not posted yet', card.budget != null && card.budget !== '' ? usdOrLabel(card.budget) : '', Array.isArray(card.skills) && card.skills.length ? card.skills.slice(0, 6).join(', ') : ''];
      const links = [more(card.href, 'Review the draft', 'ora-btn ora-btn-primary'), more(card.assistantHref, 'Refine with Hire with AI', 'ora-btn ora-btn-ghost')].filter(Boolean).join('');
      return cardShell('draft', card.title || 'Task draft', facts(detail), links ? `<div class="ora-actions">${links}</div>` : '');
    }
    case 'link': {
      const anchor = link(card.href, card.label || 'Open', 'ora-btn ora-btn-ghost');
      return anchor ? `<p class="ora-card ora-card-link">${anchor}</p>` : '';
    }
    case 'notice': {
      const tone = ['success', 'info', 'error'].includes(card.tone) ? card.tone : 'info';
      return card.text ? `<p class="ora-notice" data-tone="${tone}"${tone === 'error' ? ' role="alert"' : ''}>${esc(card.text)}</p>` : '';
    }
    case 'confirm':
      return confirmMarkup(card, local, now);
    default:
      return '';
  }
}

/** A short, stable id fragment for a piece of text (for element ids). */
function hashKey(text) {
  let hash = 0;
  for (const char of String(text)) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash).toString(36);
}

/** The send command a draft's Send button issues: the client's own explicit "send" request. */
export function draftSendMessage(to, body) {
  return `Send ${String(to || '').trim()}: ${String(body || '').trim()}`.slice(0, ORA_MAX_MESSAGE);
}

function confirmMarkup(card, local, now) {
  const id = String(card.actionId || '');
  const { status, remainingMs } = confirmCardState(card, local, now);
  const amount = card.amount == null || card.amount === '' || !Number.isFinite(Number(card.amount)) ? null : Number(card.amount);
  // The amount has its own row, so an "Amount" line (older replies sent one) is not repeated.
  const lines = (Array.isArray(card.lines) ? card.lines : []).map((line) => (line && typeof line === 'object' ? line : { label: '', value: String(line ?? '') }))
    .filter((line) => (line.label || line.value) && !(amount != null && /^amount$/i.test(String(line.label || '').trim())));
  const finance = card.finance === true;
  const pending = status === 'pending' && Boolean(id);
  const busy = Boolean(local.busy);
  // The server's reply says which button to press ("Release payment", "Close task"), so its label wins.
  const confirmLabel = String(card.confirmLabel || '').trim().slice(0, 40) || (finance ? 'Confirm and pay' : 'Confirm');
  const statusText = CONFIRM_STATUS_TEXT[status] || titleCase(status);
  const disabled = pending ? '' : ' disabled';
  return `<article class="ora-card ora-card-confirm" data-ora-confirm-card="${esc(id)}" data-status="${esc(status)}"${finance ? ' data-finance' : ''}>
    <header><span class="ora-confirm-kicker">${finance ? 'Payment · needs your OK' : 'Needs your OK'}</span><h4 class="ora-card-title">${esc(card.title || 'Confirm this action')}</h4></header>
    ${lines.length ? `<dl class="ora-dl ora-confirm-lines">${lines.map((line) => `<div><dt>${esc(line.label)}</dt><dd>${esc(line.value)}</dd></div>`).join('')}</dl>` : ''}
    ${amount != null ? `<p class="ora-confirm-amount"><span>Amount</span><strong>${esc(formatUsd(amount))} USD</strong></p>` : ''}
    ${card.kind === 'fund_milestone' ? '<p class="ora-confirm-next">You continue to Stripe’s secure checkout to pay.</p>' : ''}
    ${pending && remainingMs != null ? `<p class="ora-confirm-expiry">Expires in <span data-ora-countdown="${esc(id)}">${esc(formatCountdown(remainingMs))}</span></p>` : ''}
    ${local.error ? `<p class="ora-inline-error" role="alert">${esc(local.error)}</p>` : ''}
    ${local.outcome ? `<p class="ora-confirm-outcome" role="status">${esc(local.outcome)}</p>` : ''}
    <div class="ora-actions"><button type="button" class="ora-btn ora-btn-primary"${pending ? ` data-ora-confirm="${esc(id)}"` : ''}${busy ? ' disabled aria-busy="true"' : disabled}>${busy ? 'Working…' : esc(confirmLabel)}</button><button type="button" class="ora-btn ora-btn-ghost"${pending ? ` data-ora-cancel="${esc(id)}"` : ''}${busy ? ' disabled' : disabled}>Cancel</button>${pending ? '' : `<span class="ora-confirm-status">${esc(statusText)}</span>`}</div>
  </article>`;
}

/** Cards for a reply: the reply's own cards plus a confirm card for a pending action not already shown. */
export function cardsForReply(message = {}, pendingAction = null) {
  const cards = normalizeCards(message.cards);
  if (pendingAction && typeof pendingAction === 'object') {
    const id = pendingAction.actionId || pendingAction.action_id || pendingAction.id;
    if (id && !cards.some((card) => card.type === 'confirm' && (card.actionId || card.action_id) === id)) cards.push({ title: pendingAction.summary, ...pendingAction, type: 'confirm', actionId: id });
  }
  return cards;
}

/** Sidebar date: "Today", "Yesterday", a weekday within the week, else a short date. */
export function relativeDate(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = (item) => new Date(item.getFullYear(), item.getMonth(), item.getDate()).getTime();
  const diff = Math.round((day(now) - day(date)) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return date.toLocaleDateString('en-US', { weekday: 'short' });
  return shortDate(value);
}

/** Short history label: "Today", "Yesterday" or a date. */
export function historyDate(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = (item) => new Date(item.getFullYear(), item.getMonth(), item.getDate()).getTime();
  const diff = Math.round((day(now) - day(date)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return shortDate(value);
}
