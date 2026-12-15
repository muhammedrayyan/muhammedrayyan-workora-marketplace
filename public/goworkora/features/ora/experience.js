// Ask Ora panel: a right-side drawer on desktop that can expand to a full
// screen with a conversation sidebar, and a full-screen sheet on phones. It is
// created once on first open (see launcher.js) and stays mounted across in-app
// navigation so the conversation is kept. Every question goes to the ask-ora
// Edge Function, which only reads the client's own data; replies stream in
// token by token and can be stopped. Money moves and other irreversible steps
// come back as a confirm card and only run when the client presses its
// button; double clicks reuse one idempotency key. Clients whose plan has no
// AI (trial ended, turned off by an administrator, team seats full) see an
// upgrade screen instead of the chat; their chat history stays reachable so
// they can still delete it.
import {
  ORA_MAX_MESSAGE,
  ORA_PRIVACY_NOTE,
  cardMarkup,
  cardsForReply,
  cleanOraMessage,
  confirmCardState,
  createSseParser,
  draftSendMessage,
  escapeHtml as esc,
  formatCountdown,
  isOraLimitCode,
  isOraLockCode,
  normalizeCards,
  oraCountVisible,
  oraErrorFromBody,
  oraGreeting,
  oraLockMarkup,
  oraStarters,
  oraTrialMarkup,
  plainOraText,
  relativeDate,
  renderMarkdown,
  replyMessage,
  safeAppPath,
  safeRedirectUrl,
  shortcutLabel,
  statusFromErrorCode,
} from './workflow.js?v=fl-pages-20261129';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { requestStepUpCode } from '../admin-control/step-up-dialog.js?v=fl-pages-20261129';
import { lockSourceFromCode } from '../../shared/plans.js?v=fl-pages-20261129';

const PHONE_QUERY = '(max-width: 720px)';
const LAYOUT_KEY = 'goworkora.ora.layout';
const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';
const isPhone = () => Boolean(globalThis.matchMedia?.(PHONE_QUERY).matches);
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const MARK = '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9L12 2.5z"/><path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" opacity=".7"/></svg>';
const ICON = {
  send: '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>',
  stop: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>',
  copy: '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  check: '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  redo: '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  edit: '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  expand: '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M10 20H4v-6"/><path d="M20 4l-7 7"/><path d="M4 20l7-7"/></svg>',
  collapse: '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/></svg>',
  plus: '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  history: '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/></svg>',
  close: '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>',
  trash: '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>',
};

function readLayout() {
  try { return globalThis.localStorage?.getItem(LAYOUT_KEY) === 'full' ? 'full' : 'drawer'; } catch { return 'drawer'; }
}
function saveLayout(value) {
  try { globalThis.localStorage?.setItem(LAYOUT_KEY, value); } catch { /* private mode: the choice just isn't remembered */ }
}

function shellMarkup(isMac) {
  return `<div class="ora-scrim" data-ora-scrim hidden></div>
  <section class="ora-panel" id="ora-panel" role="dialog" aria-modal="true" aria-label="Ask Ora" hidden>
    <aside class="ora-side" data-ora-side aria-label="Your chats">
      <button type="button" class="ora-side-new" data-ora-new>${ICON.plus}<span>New chat</span></button>
      <p class="ora-side-label">Recent</p>
      <div class="ora-side-list" data-ora-side-list></div>
      <p class="ora-side-privacy">${esc(ORA_PRIVACY_NOTE)}</p>
    </aside>
    <div class="ora-main">
      <header class="ora-head">
        <h2 class="ora-title"><span class="ora-mark">${MARK}</span>Ask Ora</h2>
        <div class="ora-head-actions">
          <button type="button" class="ora-icon-btn ora-head-new" data-ora-new aria-label="New chat" title="New chat">${ICON.plus}</button>
          <button type="button" class="ora-icon-btn ora-head-history" data-ora-history aria-pressed="false" aria-label="Your chats" title="Your chats">${ICON.history}</button>
          <button type="button" class="ora-icon-btn ora-head-expand" data-ora-expand aria-pressed="false" aria-label="Expand to full screen" title="Expand">${ICON.expand}</button>
          <button type="button" class="ora-icon-btn ora-close" data-ora-close aria-label="Close Ask Ora" title="Close (Esc)">${ICON.close}</button>
        </div>
      </header>
      <div class="ora-body" data-ora-body tabindex="-1"></div>
      <div class="ora-sr" aria-live="polite" aria-atomic="true" data-ora-live></div>
      <form class="ora-composer" data-ora-composer>
        <div class="ora-input-wrap">
          <label class="ora-sr" for="ora-input">Message Ora</label>
          <textarea id="ora-input" rows="1" maxlength="${ORA_MAX_MESSAGE}" placeholder="Ask Ora anything about your account" autocomplete="off"></textarea>
          <button type="submit" class="ora-send" data-ora-submit aria-label="Send message" title="Send (Enter)">${ICON.send}</button>
        </div>
        <div class="ora-composer-foot">
          <small class="ora-hint">Enter to send · Shift+Enter for a new line · ${esc(shortcutLabel(isMac))} to close</small>
          <small class="ora-count" data-ora-count hidden></small>
        </div>
      </form>
    </div>
  </section>`;
}

/**
 * @param {{ supabase: any, isMac: boolean, getContext: () => object, userId?: string,
 *   onNavigate: (path: string) => void, onOpenChange?: (open: boolean) => void }} options
 */
export function createOraPanel({ supabase, isMac, getContext, onNavigate, onOpenChange = () => {}, userId = '' }) {
  const host = document.createElement('div');
  host.className = 'ora-host';
  host.innerHTML = shellMarkup(isMac);
  document.body.append(host);
  const panel = host.querySelector('#ora-panel');
  const scrim = host.querySelector('[data-ora-scrim]');
  const body = host.querySelector('[data-ora-body]');
  const live = host.querySelector('[data-ora-live]');
  const form = host.querySelector('[data-ora-composer]');
  const input = host.querySelector('#ora-input');
  const count = host.querySelector('[data-ora-count]');
  const submit = host.querySelector('[data-ora-submit]');
  const historyButton = host.querySelector('[data-ora-history]');
  const expandButton = host.querySelector('[data-ora-expand]');
  const sideList = host.querySelector('[data-ora-side-list]');

  const state = {
    open: false,
    view: 'chat',
    layout: readLayout(),
    conversationId: null,
    messages: [],
    busy: false,
    streaming: null,
    controller: null,
    error: null,
    history: null,
    historyBusy: false,
    historyError: '',
    confirm: new Map(),
    context: getContext(),
    opener: null,
    timer: 0,
    scroll: false,
    generation: 0,
    name: '',
    editing: '',
    // my_ai_entitlement(): null until read. `locked` is why AI is off ('' when it is on).
    entitlement: null,
    locked: '',
  };

  // The client's first name for the greeting (their own profile row).
  if (userId) {
    Promise.resolve(supabase.from('profiles').select('first_name,full_name,display_name').eq('id', userId).maybeSingle()).then(({ data }) => {
      state.name = data?.first_name || data?.display_name || data?.full_name || '';
      if (state.open && !state.messages.length && state.view === 'chat') render();
    }).catch(() => {});
  }

  // The client's plan decides between the chat and the upgrade screen. The
  // server enforces it on every send; this only picks what to show.
  const loadEntitlement = async () => {
    try {
      const { data, error } = await supabase.rpc('my_ai_entitlement');
      if (error || !data || typeof data !== 'object') return;
      const wasLocked = state.locked;
      state.entitlement = data;
      state.locked = data.allowed === false ? String(data.source || 'free') : '';
      if (state.open && (wasLocked !== state.locked || (!state.messages.length && state.view === 'chat'))) render();
    } catch { /* keep the chat; a send that isn't allowed still answers 402 */ }
  };
  void loadEntitlement();

  // Same readable-error pattern as the Hire-with-AI page, keeping the server's error code too.
  const invoke = async (payload) => {
    const result = await supabase.functions.invoke('ask-ora', { body: payload });
    if (result.error) {
      let errorBody = null;
      try { errorBody = await result.error.context?.json?.(); } catch { /* use the fallback */ }
      const { message, code } = oraErrorFromBody(errorBody);
      throw Object.assign(new Error(message), { code });
    }
    return result.data || {};
  };

  /** POST to ask-ora with stream:true and read the event stream (same headers supabase.functions.invoke sends). */
  const streamAsk = async (payload, onEvent, signal) => {
    const { data } = await supabase.auth.getSession();
    const base = String(supabase.functionsUrl?.href || supabase.functionsUrl || '').replace(/\/$/, '');
    const key = supabase.supabaseKey || '';
    const response = await fetch(`${base}/ask-ora`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${data?.session?.access_token || key}` },
      body: JSON.stringify({ ...payload, stream: true }),
    });
    const type = response.headers.get('content-type') || '';
    if (!response.ok || !type.includes('text/event-stream') || !response.body) {
      let errorBody = null;
      try { errorBody = await response.json(); } catch { /* use the fallback */ }
      if (response.ok && errorBody?.message) { onEvent('done', errorBody); return; }
      const { message, code } = oraErrorFromBody(errorBody);
      throw Object.assign(new Error(message), { code });
    }
    const parser = createSseParser(onEvent);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.flush();
  };

  const addReply = (data) => {
    const reply = replyMessage(data);
    if (!reply.content && !reply.cards.length) return;
    state.messages = [...state.messages, { ...reply, id: reply.id || `reply-${Date.now()}` }];
    state.scroll = true;
    live.textContent = reply.content ? `Ora: ${plainOraText(reply.content).slice(0, 400)}` : '';
  };

  /* Rendering ------------------------------------------------------------ */

  function greetingMarkup() {
    const starters = oraStarters(state.context);
    return `<div class="ora-empty"><span class="ora-empty-mark">${MARK}</span><h3>${esc(oraGreeting(state.name))}</h3>${oraTrialMarkup(state.entitlement)}<p>What can I help you with today? I see only your own GoWorkora account.</p>
      <div class="ora-starters">${starters.map((item) => `<button type="button" class="ora-starter" data-ora-send="${esc(item.label)}"><strong>${esc(item.label)}</strong><span>${esc(item.hint)}</span></button>`).join('')}</div></div>`;
  }

  const lastIndex = (role) => { for (let index = state.messages.length - 1; index >= 0; index -= 1) if (state.messages[index].role === role) return index; return -1; };

  function userMarkup(message, index) {
    const isLast = index === lastIndex('user');
    if (state.editing && state.editing === message.id && isLast) {
      return `<div class="ora-msg ora-msg-user is-editing" data-msg="${esc(message.id)}"><form class="ora-edit" data-ora-edit-form><label class="ora-sr" for="ora-edit-input">Edit your message</label><textarea id="ora-edit-input" rows="2" maxlength="${ORA_MAX_MESSAGE}">${esc(message.content)}</textarea><div class="ora-actions"><button type="button" class="ora-btn ora-btn-quiet" data-ora-edit-cancel>Cancel</button><button type="submit" class="ora-btn ora-btn-primary">Send</button></div></form></div>`;
    }
    const canEdit = isLast && !state.busy;
    return `<div class="ora-msg ora-msg-user" data-msg="${esc(message.id)}"><div class="ora-bubble">${renderMarkdown(message.content)}</div>${canEdit ? `<div class="ora-msg-actions"><button type="button" class="ora-tool" data-ora-edit="${esc(message.id)}" aria-label="Edit your last message" title="Edit">${ICON.edit}</button></div>` : ''}</div>`;
  }

  function assistantInner(message, index) {
    const streaming = state.streaming === message.id;
    const now = Date.now();
    const text = String(message.content || '').trim();
    const cards = streaming ? '' : normalizeCards(message.cards).map((card) => cardMarkup(card, { local: state.confirm.get(card.actionId || card.action_id) || {}, now })).join('');
    const steps = Array.isArray(message.steps) ? message.steps : [];
    const thinking = streaming && !text
      ? (steps.length
        ? `<div class="ora-steps" role="status">${steps.map((step, at) => `<span class="ora-step${at === steps.length - 1 ? ' is-current' : ''}">${at === steps.length - 1 ? '<i class="ora-spin" aria-hidden="true"></i>' : '<i class="ora-tick" aria-hidden="true">✓</i>'}${esc(step)}…</span>`).join('')}</div>`
        : '<div class="ora-typing" role="status"><i></i><i></i><i></i><span class="ora-sr">Ora is thinking</span></div>')
      : '';
    const checked = !streaming && steps.length ? `<p class="ora-checked">Checked: ${esc(steps.map((step) => step.charAt(0).toLowerCase() + step.slice(1)).join(' · '))}</p>` : '';
    const caret = streaming && text ? '<span class="ora-caret" aria-hidden="true"></span>' : '';
    const isLast = index === lastIndex('assistant') && index === state.messages.length - 1;
    const actions = !streaming && (text || cards) ? `<div class="ora-msg-actions">${text ? `<button type="button" class="ora-tool" data-ora-copy="${esc(message.id)}" aria-label="Copy reply" title="Copy">${ICON.copy}</button>` : ''}${isLast && !state.busy && lastIndex('user') >= 0 ? `<button type="button" class="ora-tool" data-ora-regenerate aria-label="Regenerate reply" title="Regenerate">${ICON.redo}</button>` : ''}${message.stopped ? '<span class="ora-stopped">Stopped</span>' : ''}</div>` : '';
    return `${thinking}${text ? `<div class="ora-text">${renderMarkdown(text)}${caret}</div>` : ''}${cards ? `<div class="ora-cards">${cards}</div>` : ''}${checked}${actions}`;
  }

  function assistantMarkup(message, index) {
    return `<div class="ora-msg ora-msg-assistant" data-msg="${esc(message.id)}"${state.streaming === message.id ? ' data-streaming' : ''}><span class="ora-avatar" aria-hidden="true">${MARK}</span><div class="ora-msg-body">${assistantInner(message, index)}</div></div>`;
  }

  function chatMarkup() {
    if (!state.messages.length && !state.busy && !state.error) return greetingMarkup();
    const loading = state.busy && !state.streaming ? '<div class="ora-msg ora-msg-assistant"><span class="ora-avatar" aria-hidden="true">' + MARK + '</span><div class="ora-msg-body"><div class="ora-typing" role="status"><i></i><i></i><i></i><span class="ora-sr">Loading</span></div></div></div>' : '';
    const error = state.error?.notice ? `<p class="ora-inline-notice" role="status">${esc(state.error.text)}</p>` : state.error ? `<div class="ora-inline-error" role="alert"><span>${esc(state.error.text)}</span>${state.error.retry ? '<button type="button" class="ora-btn ora-btn-ghost" data-ora-retry>Try again</button>' : ''}</div>` : '';
    return `<div class="ora-stream">${state.messages.map((message, index) => (message.role === 'user' ? userMarkup(message, index) : assistantMarkup(message, index))).join('')}${loading}${error}</div>`;
  }

  function historyRows(list, { compact = false } = {}) {
    if (!list.length) return `<p class="ora-muted ora-pad">${compact ? 'No chats yet.' : 'No past chats yet. Your conversations with Ora appear here.'}</p>`;
    return `<ul class="ora-history-list">${list.map((item) => `<li${item.id === state.conversationId ? ' aria-current="true"' : ''}><button type="button" class="ora-history-open" data-ora-open-conv="${esc(item.id)}"><strong>${esc(item.title || 'Untitled chat')}</strong><small>${esc(relativeDate(item.updated_at))}</small></button><button type="button" class="ora-icon-btn ora-history-delete" data-ora-delete-conv="${esc(item.id)}" aria-label="Delete chat: ${esc(item.title || 'Untitled chat')}" title="Delete chat">${ICON.trash}</button></li>`).join('')}</ul>`;
  }

  function historyMarkup() {
    if (state.historyBusy && !state.history) return '<p class="ora-muted ora-pad" role="status">Loading your chats…</p>';
    const list = state.history || [];
    return `<div class="ora-history"><div class="ora-history-head"><h3>Your chats</h3><button type="button" class="ora-btn ora-btn-quiet" data-ora-back>Back to chat</button></div>
      ${state.historyError ? `<p class="ora-inline-error" role="alert">${esc(state.historyError)}</p>` : ''}${historyRows(list)}
      ${list.length ? '<button type="button" class="ora-btn ora-btn-danger" data-ora-clear>Clear all history</button>' : ''}</div>`;
  }

  function renderSide() {
    if (!isFull()) return;
    if (state.history === null && !state.historyBusy) { void loadHistory(); return; }
    const focusId = sideList.contains(document.activeElement) ? document.activeElement.getAttribute('data-ora-open-conv') : null;
    sideList.innerHTML = state.historyBusy && !state.history ? '<p class="ora-muted ora-pad">Loading…</p>' : historyRows(state.history || [], { compact: true });
    if (focusId) sideList.querySelector(`[data-ora-open-conv="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
  }

  const isFull = () => state.layout === 'full' && !isPhone();

  function syncLayout() {
    const full = isFull();
    panel.dataset.layout = full ? 'full' : 'drawer';
    expandButton.setAttribute('aria-pressed', full ? 'true' : 'false');
    expandButton.setAttribute('aria-label', full ? 'Back to side panel' : 'Expand to full screen');
    expandButton.title = full ? 'Back to side panel' : 'Expand';
    expandButton.innerHTML = full ? ICON.collapse : ICON.expand;
    if (full && state.view === 'history') state.view = 'chat';
  }

  function updateComposer() {
    const streaming = Boolean(state.streaming);
    input.disabled = state.busy && !streaming;
    submit.disabled = state.busy && !streaming;
    submit.classList.toggle('is-stop', streaming);
    submit.innerHTML = streaming ? ICON.stop : ICON.send;
    submit.setAttribute('aria-label', streaming ? 'Stop generating' : 'Send message');
    submit.title = streaming ? 'Stop' : 'Send (Enter)';
    if (streaming) submit.setAttribute('data-ora-stop', ''); else submit.removeAttribute('data-ora-stop');
    form.toggleAttribute('data-busy', state.busy);
  }

  function render() {
    const keepFocus = panel.contains(document.activeElement) ? document.activeElement : null;
    const focusAttr = keepFocus ? ['data-ora-confirm', 'data-ora-cancel'].find((name) => keepFocus.hasAttribute?.(name)) : '';
    const focusKey = focusAttr ? `[${focusAttr}="${CSS.escape(keepFocus.getAttribute(focusAttr))}"]` : '';
    // Drafts the client is editing keep their text across a re-render.
    const drafts = new Map([...body.querySelectorAll('[data-ora-draft] textarea')].map((area) => [area.id, area.value]));
    syncLayout();
    const locked = Boolean(state.locked) && state.view === 'chat';
    body.innerHTML = state.view === 'history' ? historyMarkup() : locked ? oraLockMarkup(state.locked, MARK) : chatMarkup();
    form.hidden = locked;
    drafts.forEach((value, id) => { const area = body.querySelector(`#${CSS.escape(id)}`); if (area) area.value = value; });
    historyButton.setAttribute('aria-pressed', state.view === 'history' ? 'true' : 'false');
    updateComposer();
    renderSide();
    if (state.scroll && state.view === 'chat') { state.scroll = false; requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; }); }
    if (state.editing) { const area = body.querySelector('#ora-edit-input'); if (area && document.activeElement !== area) { area.focus(); area.setSelectionRange(area.value.length, area.value.length); } }
    else if (keepFocus && !panel.contains(document.activeElement)) {
      const again = focusKey ? body.querySelector(focusKey) : null;
      const fallback = locked ? body.querySelector('[data-ora-leave]') : null;
      (again && !again.disabled ? again : fallback || (!input.disabled ? input : body)).focus({ preventScroll: true });
    }
    syncTimer();
  }

  /** Repaints only the reply that is streaming (cheap, keeps the rest of the chat still). */
  let paintQueued = false;
  function paintStreaming() {
    if (paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(() => {
      paintQueued = false;
      const index = state.messages.findIndex((message) => message.id === state.streaming);
      const node = index >= 0 ? body.querySelector(`[data-msg="${CSS.escape(state.streaming)}"] .ora-msg-body`) : null;
      if (!node) { render(); return; }
      const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
      node.innerHTML = assistantInner(state.messages[index], index);
      if (nearBottom) body.scrollTop = body.scrollHeight;
    });
  }

  /* Countdown for open confirm cards ------------------------------------- */

  function pendingConfirmCards() {
    return [...body.querySelectorAll('[data-ora-confirm-card][data-status="pending"]')];
  }

  function tick() {
    const now = Date.now();
    let expired = false;
    for (const message of state.messages) {
      for (const card of normalizeCards(message.cards)) {
        if (card.type !== 'confirm') continue;
        const id = card.actionId || card.action_id;
        const local = state.confirm.get(id) || {};
        const { status, remainingMs } = confirmCardState(card, local, now);
        const clock = body.querySelector(`[data-ora-countdown="${CSS.escape(String(id))}"]`);
        if (status === 'expired' && clock) expired = true;
        else if (clock && remainingMs != null) clock.textContent = formatCountdown(remainingMs);
      }
    }
    if (expired) render();
  }

  function syncTimer() {
    const needed = state.open && state.view === 'chat' && pendingConfirmCards().length > 0;
    if (needed && !state.timer) state.timer = setInterval(tick, 1000);
    if (!needed && state.timer) { clearInterval(state.timer); state.timer = 0; }
  }

  /* Conversation ---------------------------------------------------------- */

  /**
   * Sends a message and streams the reply. `display` is the short label the
   * client saw (a chip); `replaceLast` regenerates or edits the last exchange.
   */
  async function send(text, { display = '', replaceLast = false } = {}) {
    const message = cleanOraMessage(text);
    if (!message || state.busy) return;
    if (state.view !== 'chat') state.view = 'chat';
    if (state.locked) { render(); return; }
    const generation = state.generation;
    const shown = cleanOraMessage(display) || message;
    if (replaceLast) {
      const from = lastIndex('user');
      if (from >= 0) state.messages = state.messages.slice(0, from);
    }
    const replyId = `stream-${Date.now()}`;
    const sentId = `local-${Date.now()}`;
    state.messages = [...state.messages, { id: sentId, role: 'user', content: shown, send: message, display: shown !== message ? shown : '' }, { id: replyId, role: 'assistant', content: '', cards: [] }];
    state.busy = true; state.streaming = replyId; state.error = null; state.scroll = true; state.editing = '';
    if (!replaceLast) { input.value = ''; updateCount(); }
    live.textContent = '';
    const controller = new AbortController();
    state.controller = controller;
    render();
    const reply = () => state.messages.find((item) => item.id === replyId);
    let finished = false;
    try {
      state.context = getContext();
      // The server reads a task slug from `path`; ids are only sent when they are UUIDs.
      const { path, taskId, contractId } = state.context;
      const payload = { action: 'send', conversationId: state.conversationId || undefined, message, display: shown !== message ? shown : undefined, replaceLast: replaceLast || undefined, context: { path, taskId, contractId } };
      await streamAsk(payload, (event, data) => {
        if (generation !== state.generation) return;
        const current = reply();
        if (!current) return;
        if (event === 'meta' && data?.conversationId) state.conversationId = data.conversationId;
        else if (event === 'delta' && typeof data?.text === 'string') { current.content += data.text; paintStreaming(); }
        else if (event === 'step' && typeof data?.label === 'string') {
          // What Ora is looking up right now; kept (deduplicated, four at most) as "Checked …" under the reply.
          const label = data.label.slice(0, 120);
          current.steps = [...(current.steps || []).filter((item) => item !== label), label].slice(-4);
          paintStreaming();
        }
        else if (event === 'cards') current.cards = normalizeCards(data?.cards);
        else if (event === 'pending') current.pending = data?.pendingAction || null;
        else if (event === 'error') throw Object.assign(new Error(data?.message || 'Ora could not answer right now. Try again.'), { code: data?.code });
        else if (event === 'done') {
          finished = true;
          if (data?.conversationId) state.conversationId = data.conversationId;
          const stored = data?.message || {};
          current.id = stored.id || current.id;
          current.content = String(stored.content ?? current.content);
          current.cards = cardsForReply({ cards: stored.cards?.length ? stored.cards : current.cards }, data?.pendingAction || current.pending);
          current.source = stored.source;
          current.stopped = Boolean(data?.stopped);
          state.streaming = null;
          state.history = null;
          live.textContent = `Ora: ${plainOraText(current.content).slice(0, 400)}${current.cards.some((card) => card.type === 'confirm') ? ' A confirmation is waiting for you.' : ''}`;
        }
      }, controller.signal);
      if (!finished && generation === state.generation && !controller.signal.aborted) throw new Error('The answer was cut off. Try again.');
    } catch (error) {
      if (generation !== state.generation) return;
      const current = reply();
      if (controller.signal.aborted) {
        // Stopped: keep the words already shown; the server stores the same.
        if (current) { current.stopped = true; current.cards = []; if (!current.content.trim()) state.messages = state.messages.filter((item) => item.id !== replyId); }
        live.textContent = 'Stopped.';
      } else if (isOraLockCode(error.code) || isOraLimitCode(error.code)) {
        // Nothing was stored: take the message back out and leave it in the box.
        state.messages = state.messages.filter((item) => item.id !== replyId && item.id !== sentId);
        if (!replaceLast) { input.value = message; updateCount(); }
        if (isOraLockCode(error.code)) {
          state.locked = lockSourceFromCode(error.code, state.entitlement);
          void loadEntitlement();
        } else state.error = { text: error.message, notice: true };
      } else {
        if (current && !current.content.trim()) state.messages = state.messages.filter((item) => item.id !== replyId);
        state.error = { text: error.message || 'Ora could not answer right now. Try again.', retry: { message, display: shown !== message ? shown : '' } };
      }
    } finally {
      if (generation === state.generation) {
        state.busy = false; state.streaming = null; state.controller = null; state.scroll = true; state.history = null;
        render();
        if (state.open && !panel.contains(document.activeElement)) (state.locked ? body.querySelector('[data-ora-leave]') : input)?.focus();
      }
    }
  }

  function stop() {
    state.controller?.abort();
  }

  function retry() {
    const pending = state.error?.retry;
    if (!pending) return;
    const last = state.messages.at(-1);
    if (last?.role === 'user' && (last.send || last.content) === pending.message) state.messages = state.messages.slice(0, -1);
    state.error = null;
    void send(pending.message, { display: pending.display });
  }

  function regenerate() {
    const index = lastIndex('user');
    if (index < 0 || state.busy) return;
    const previous = state.messages[index];
    void send(previous.send || previous.content, { display: previous.display || '', replaceLast: true });
  }

  function newChat() {
    if (state.busy) stop();
    state.generation += 1;
    state.conversationId = null; state.messages = []; state.busy = false; state.streaming = null; state.error = null; state.view = 'chat'; state.editing = '';
    state.confirm.clear();
    state.context = getContext();
    live.textContent = 'New chat started.';
    render();
    input.focus();
  }

  async function copyText(text, button) {
    try {
      await globalThis.navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
      document.body.append(area); area.select();
      try { document.execCommand('copy'); } catch { /* nothing else to try */ }
      area.remove();
    }
    live.textContent = 'Copied.';
    if (button) {
      const before = button.innerHTML;
      button.classList.add('is-done');
      if (button.classList.contains('ora-tool')) button.innerHTML = ICON.check; else button.textContent = 'Copied';
      setTimeout(() => { button.classList.remove('is-done'); button.innerHTML = before; }, 1400);
    }
  }

  // Admin Ora: sensitive actions need a fresh authenticator code first, the
  // same dialog the admin pages use. Resolves false when cancelled.
  async function verifyStepUp() {
    const factors = await supabase.auth.mfa.listFactors();
    const factorId = factors.data?.totp?.find((factor) => factor.status === 'verified')?.id;
    if (!factorId) return false;
    return requestStepUpCode({
      verify: async (code) => {
        const result = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
        if (result.error) return 'That code did not work. Use the newest code from your authenticator app.';
        const audit = await supabase.rpc('record_admin_mfa_verification');
        return audit.error ? 'The code was accepted but could not be recorded. Try again.' : '';
      },
    });
  }

  async function confirmAction(id) {
    const local = state.confirm.get(id) || { key: newKey() };
    if (!local.key) local.key = newKey();
    if (local.busy || (local.status && local.status !== 'pending')) return;
    const card = state.messages.flatMap((message) => message.cards || []).find((item) => item.type === 'confirm' && (item.actionId || item.action_id) === id);
    if (card?.stepUp && !(await verifyStepUp())) return;
    local.busy = true; local.error = '';
    state.confirm.set(id, local);
    render();
    try {
      const data = await invoke({ action: 'confirm', actionId: id, idempotencyKey: local.key });
      local.busy = false;
      local.status = ['done', 'failed'].includes(data.status) ? data.status : 'done';
      addReply(data);
      const redirect = local.status === 'done' && data.redirectUrl ? safeRedirectUrl(data.redirectUrl) : '';
      if (redirect) {
        local.status = 'redirected'; local.outcome = 'Opening secure checkout…';
        render();
        globalThis.location.assign(redirect);
        return;
      }
    } catch (error) {
      // The same idempotency key is reused on the next click, so a retry can never run twice.
      local.busy = false;
      const settled = statusFromErrorCode(error.code);
      if (settled) local.status = settled; else local.error = error.message;
    }
    render();
  }

  async function cancelAction(id) {
    const local = state.confirm.get(id) || { key: newKey() };
    if (local.busy || (local.status && local.status !== 'pending')) return;
    local.busy = true; local.error = '';
    state.confirm.set(id, local);
    render();
    try {
      const data = await invoke({ action: 'cancel', actionId: id });
      local.status = 'cancelled';
      addReply(data);
    } catch (error) {
      const settled = statusFromErrorCode(error.code);
      if (settled) local.status = settled; else local.error = error.message;
    }
    local.busy = false;
    render();
  }

  /* History ---------------------------------------------------------------- */

  async function loadHistory() {
    state.historyBusy = true; state.historyError = '';
    const { data, error } = await supabase.from('ora_conversations').select('id,title,updated_at').order('updated_at', { ascending: false }).limit(50);
    state.historyBusy = false;
    if (error) state.historyError = 'Your chats could not be loaded. Try again.';
    else state.history = data || [];
    if (state.view === 'history') render(); else renderSide();
  }

  async function showHistory() {
    state.view = 'history'; state.historyError = '';
    render();
    await loadHistory();
    body.querySelector('.ora-history-open, [data-ora-back]')?.focus();
  }

  async function openConversation(id) {
    if (state.busy) stop();
    state.generation += 1;
    state.view = 'chat'; state.busy = true; state.streaming = null; state.error = null; state.messages = []; state.confirm.clear(); state.editing = '';
    state.conversationId = id;
    render();
    const generation = state.generation;
    const { data, error } = await supabase.from('ora_messages').select('*').eq('conversation_id', id).order('created_at', { ascending: true }).limit(200);
    if (generation !== state.generation) return;
    state.busy = false;
    if (error) { state.error = { text: 'That chat could not be opened. Try again.' }; render(); return; }
    state.messages = (data || []).filter((row) => row.role === 'user' || row.role === 'assistant').map((row) => ({ id: row.id, role: row.role, content: row.content || '', cards: row.cards || [], source: row.source }));
    state.scroll = true;
    render();
    if (!isPhone()) input.focus();
  }

  async function deleteConversation(id) {
    const item = (state.history || []).find((row) => row.id === id);
    const ok = await confirmDialog({ title: 'Delete this chat?', message: `“${item?.title || 'Untitled chat'}” is removed for good. Nothing in your account changes.`, confirmLabel: 'Delete chat', cancelLabel: 'Keep chat', tone: 'danger' });
    if (ok !== true) return;
    try {
      await invoke({ action: 'delete_conversation', conversationId: id });
      state.history = (state.history || []).filter((row) => row.id !== id);
      if (state.conversationId === id) { state.generation += 1; state.conversationId = null; state.messages = []; state.confirm.clear(); state.busy = false; state.streaming = null; }
      live.textContent = 'Chat deleted.';
    } catch (error) { state.historyError = error.message; }
    render();
    (panel.querySelector('.ora-history-open') || body.querySelector('[data-ora-back]') || input)?.focus();
  }

  async function clearHistory() {
    const ok = await confirmDialog({ title: 'Clear all Ora history?', message: 'Every chat with Ora and everything Ora remembers (including notes you asked it to keep) is deleted for good. Your tasks, contracts and payments are not affected.', confirmLabel: 'Clear all history', cancelLabel: 'Keep history', tone: 'danger' });
    if (ok !== true) return;
    try {
      await invoke({ action: 'clear_history' });
      state.history = [];
      state.generation += 1;
      state.conversationId = null; state.messages = []; state.confirm.clear(); state.busy = false; state.streaming = null;
      live.textContent = 'All Ora history cleared.';
    } catch (error) { state.historyError = error.message; }
    render();
    body.querySelector('[data-ora-back]')?.focus();
  }

  /* Open, close, focus ---------------------------------------------------- */

  function open({ opener = null } = {}) {
    if (state.open) { if (!form.hidden) input.focus(); return; }
    state.opener = opener && opener !== document.body && !panel.contains(opener) ? opener : document.activeElement;
    state.open = true;
    state.context = getContext();
    panel.hidden = false; scrim.hidden = false;
    requestAnimationFrame(() => panel.classList.add('is-open'));
    onOpenChange(true);
    render();
    (state.locked && state.view === 'chat' ? body.querySelector('[data-ora-leave]') : input)?.focus({ preventScroll: true });
    // Re-read the plan on every open: a trial can end, or an upgrade land, while the page is open.
    void loadEntitlement();
  }

  function close({ restoreFocus = true } = {}) {
    if (!state.open) return;
    state.open = false;
    panel.classList.remove('is-open');
    panel.hidden = true; scrim.hidden = true;
    onOpenChange(false);
    syncTimer();
    const target = state.opener;
    state.opener = null;
    if (restoreFocus && target && document.contains(target) && !target.closest?.('[inert],[hidden]') && typeof target.focus === 'function') target.focus({ preventScroll: true });
    else document.querySelector('[data-ora-launch]')?.focus?.({ preventScroll: true });
  }

  function toggleLayout() {
    state.layout = isFull() ? 'drawer' : 'full';
    saveLayout(state.layout);
    render();
    live.textContent = isFull() ? 'Full screen.' : 'Side panel.';
    expandButton.focus({ preventScroll: true });
  }

  function trapFocus(event) {
    const items = [...panel.querySelectorAll(FOCUSABLE)].filter((item) => item.offsetParent !== null || item === document.activeElement);
    if (!items.length) return;
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
  }

  function updateCount() {
    const length = input.value.length;
    const visible = oraCountVisible(length);
    count.hidden = !visible;
    count.textContent = visible ? `${length}/${ORA_MAX_MESSAGE}` : '';
    count.toggleAttribute('data-near', length > ORA_MAX_MESSAGE - 100);
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  }

  /* Events ------------------------------------------------------------------ */

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      if (state.editing) { state.editing = ''; render(); input.focus(); return; }
      close();
      return;
    }
    if (event.key === 'Tab') trapFocus(event);
  });
  scrim.addEventListener('click', () => close());
  input.addEventListener('input', updateCount);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!state.streaming) void send(input.value); }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (state.streaming) { stop(); return; }
    void send(input.value);
  });
  host.querySelectorAll('[data-ora-new]').forEach((button) => button.addEventListener('click', newChat));
  host.querySelector('[data-ora-close]').addEventListener('click', () => close());
  expandButton.addEventListener('click', toggleLayout);
  historyButton.addEventListener('click', () => { if (state.view === 'history') { state.view = 'chat'; render(); input.focus(); } else void showHistory(); });
  globalThis.matchMedia?.(PHONE_QUERY)?.addEventListener?.('change', () => { if (state.open) render(); });

  panel.addEventListener('click', (event) => {
    const target = event.target.closest?.('[data-ora-route],[data-ora-leave],[data-ora-not-now],[data-ora-send],[data-ora-retry],[data-ora-confirm],[data-ora-cancel],[data-ora-open-conv],[data-ora-delete-conv],[data-ora-clear],[data-ora-back],[data-ora-copy],[data-ora-regenerate],[data-ora-edit],[data-ora-edit-cancel],[data-ora-draft-send],[data-ora-draft-copy]');
    if (!target || !panel.contains(target) || form.contains(target)) return;
    if (target.hasAttribute('data-ora-route')) {
      // Let modified clicks open a new tab as usual.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      const path = safeAppPath(target.dataset.oraRoute);
      event.preventDefault();
      if (!path) return;
      if (isPhone() || isFull()) close({ restoreFocus: false });
      onNavigate(path);
      return;
    }
    if (target.hasAttribute('data-ora-not-now')) { close(); return; }
    if (target.hasAttribute('data-ora-leave')) {
      // "See plans" or "Contact support": close Ora and go there.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      const path = safeAppPath(target.dataset.oraLeave);
      if (!path) return;
      close({ restoreFocus: false });
      onNavigate(path);
      return;
    }
    if (target.hasAttribute('data-ora-send')) { void send(target.dataset.oraSend, { display: target.dataset.oraDisplay || '' }); return; }
    if (target.hasAttribute('data-ora-retry')) { retry(); return; }
    if (target.hasAttribute('data-ora-confirm')) { void confirmAction(target.dataset.oraConfirm); return; }
    if (target.hasAttribute('data-ora-cancel')) { void cancelAction(target.dataset.oraCancel); return; }
    if (target.hasAttribute('data-ora-open-conv')) { void openConversation(target.dataset.oraOpenConv); return; }
    if (target.hasAttribute('data-ora-delete-conv')) { void deleteConversation(target.dataset.oraDeleteConv); return; }
    if (target.hasAttribute('data-ora-clear')) { void clearHistory(); return; }
    if (target.hasAttribute('data-ora-back')) { state.view = 'chat'; render(); input.focus(); return; }
    if (target.hasAttribute('data-ora-copy')) {
      const message = state.messages.find((item) => item.id === target.dataset.oraCopy);
      if (message) void copyText(plainOraText(message.content), target);
      return;
    }
    if (target.hasAttribute('data-ora-regenerate')) { regenerate(); return; }
    if (target.hasAttribute('data-ora-edit')) { state.editing = target.dataset.oraEdit; render(); return; }
    if (target.hasAttribute('data-ora-edit-cancel')) { state.editing = ''; render(); input.focus(); return; }
    const draft = target.closest('[data-ora-draft]');
    if (draft && target.hasAttribute('data-ora-draft-copy')) { void copyText(draft.querySelector('textarea')?.value || '', target); return; }
    if (draft && target.hasAttribute('data-ora-draft-send')) {
      const text = String(draft.querySelector('textarea')?.value || '').trim();
      // Pressing Send is the client's explicit instruction; it goes to Ora as a send command.
      if (text) void send(draftSendMessage(draft.dataset.to, text), { display: target.dataset.display || 'Send it' });
    }
  });

  panel.addEventListener('submit', (event) => {
    const edit = event.target.closest?.('[data-ora-edit-form]');
    if (!edit) return;
    event.preventDefault();
    const text = cleanOraMessage(edit.querySelector('textarea')?.value || '');
    if (!text) return;
    state.editing = '';
    void send(text, { replaceLast: true });
  });
  panel.addEventListener('keydown', (event) => {
    if (event.target?.id === 'ora-edit-input' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      event.target.closest('form')?.requestSubmit();
    }
  });

  render();

  return {
    open,
    close,
    isOpen: () => state.open,
    send: (text) => send(text),
    routeChanged(nextContext) {
      state.context = nextContext;
      if (state.open && state.view === 'chat' && !state.messages.length && !state.busy) render();
    },
    destroy() {
      state.generation += 1;
      state.controller?.abort();
      if (state.timer) clearInterval(state.timer);
      if (state.open) { state.open = false; onOpenChange(false); }
      host.remove();
    },
  };
}
