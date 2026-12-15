// Timesheets (formerly "work diary"): time a freelancer records against an
// hourly contract. Shared by the contract page's Timesheet tab and the
// freelancer's Timesheet report, so both show and edit entries the same way.
// Rules live in the database (supabase/migrations/20261129110000_timesheets.sql):
// the client can lock manual edits, tracked time cannot be re-timed, and the
// first edit keeps the original minutes so the client can see what changed.

import { confirmDialog } from './confirm-dialog.js?v=fl-pages-20261129';

export const ENTRY_FIELDS = 'id,contract_id,work_date,minutes,memo,billable,status,source,original_minutes,edited_at,created_at,updated_at';

export const CAPTURE_MODES = Object.freeze([
  ['off', 'Off', 'Time only. The tracker takes no screenshots.'],
  ['active_screen', 'Active screen', 'A screenshot of the screen in use, about every 10 minutes.'],
  ['all_displays', 'All displays', 'Screenshots of every connected monitor.'],
  ['all_displays_webcam', 'All displays + webcam', 'Every monitor, plus a webcam photo — only if the freelancer agrees.'],
]);

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');

export function formatDuration(minutes) {
  const safe = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(safe / 60), rest = safe % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function localDateValue(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Monday of the week that contains an ISO date (YYYY-MM-DD), as YYYY-MM-DD. */
export function weekStart(isoDate) {
  const date = new Date(`${isoDate}T12:00:00`);
  const offset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offset);
  return localDateValue(date);
}

/** Entries grouped by week (newest first), voided entries left out. */
export function groupByWeek(entries = []) {
  const weeks = new Map();
  for (const entry of entries) {
    if (entry.status === 'void') continue;
    const key = weekStart(entry.work_date);
    if (!weeks.has(key)) weeks.set(key, { start: key, minutes: 0, entries: [] });
    const week = weeks.get(key);
    week.minutes += Number(entry.minutes) || 0;
    week.entries.push(entry);
  }
  return [...weeks.values()]
    .sort((a, b) => b.start.localeCompare(a.start))
    .map((week) => ({ ...week, entries: week.entries.sort((a, b) => b.work_date.localeCompare(a.work_date)) }));
}

export function timesheetTotals(entries = [], today = new Date()) {
  const thisWeek = weekStart(localDateValue(today));
  const last = new Date(`${thisWeek}T12:00:00`);
  last.setDate(last.getDate() - 7);
  const lastWeek = localDateValue(last);
  let week = 0, previous = 0, total = 0;
  for (const entry of entries) {
    if (entry.status === 'void') continue;
    const minutes = Number(entry.minutes) || 0;
    total += minutes;
    const start = weekStart(entry.work_date);
    if (start === thisWeek) week += minutes;
    else if (start === lastWeek) previous += minutes;
  }
  return { thisWeekMinutes: week, lastWeekMinutes: previous, totalMinutes: total };
}

/** First day (Monday, YYYY-MM-DD) of last week: the oldest entry the week totals need. */
export function lastWeekStart(today = new Date()) {
  const start = new Date(`${weekStart(localDateValue(today))}T12:00:00`);
  start.setDate(start.getDate() - 7);
  return localDateValue(start);
}

/** CSV file name for a timesheet export, e.g. "goworkora-timesheet-design-retainer.csv". */
export function timesheetFileName(label = '') {
  const slug = String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
  return `goworkora-timesheet${slug ? `-${slug}` : ''}.csv`;
}

export function validateTimesheetEntry({ workDate, hours, memo }, today = new Date()) {
  const errors = {};
  const value = Number(hours);
  if (!workDate) errors.workDate = 'Choose the date the work was done.';
  else if (workDate > localDateValue(today)) errors.workDate = 'Time cannot be dated in the future.';
  if (!Number.isFinite(value) || value <= 0 || value > 24) errors.hours = 'Enter more than 0 and no more than 24 hours.';
  const text = String(memo || '').trim();
  if (text.length < 3 || text.length > 2000) errors.memo = 'Describe the work in 3 to 2,000 characters.';
  return errors;
}

export function timesheetCsv(entries = [], contractTitles = new Map()) {
  const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const rows = [['Work date', 'Contract', 'Hours', 'Minutes', 'Memo', 'Source', 'Edited', 'Original hours', 'Billable', 'Status']];
  for (const entry of entries) {
    rows.push([
      entry.work_date, contractTitles.get(entry.contract_id) || '', (Number(entry.minutes) / 60).toFixed(2), entry.minutes, entry.memo,
      entry.source === 'tracker' ? 'Tracked' : 'Manual', entry.edited_at ? 'Yes' : 'No',
      entry.original_minutes != null ? (Number(entry.original_minutes) / 60).toFixed(2) : '', entry.billable === false ? 'No' : 'Yes', entry.status,
    ]);
  }
  return rows.map((row) => row.map(cell).join(',')).join('\n');
}

const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const weekLabel = (start) => {
  const end = new Date(`${start}T12:00:00`);
  end.setDate(end.getDate() + 6);
  const options = { day: 'numeric', month: 'short' };
  return `${new Date(`${start}T12:00:00`).toLocaleDateString(undefined, options)} – ${end.toLocaleDateString(undefined, { ...options, year: 'numeric' })}`;
};

/**
 * Weekly tables of entries. canEdit(entry) decides whether Edit/Delete show.
 * contractTitles (Map) adds a contract column when entries span contracts.
 */
export function timesheetEntriesMarkup(entries, { canEdit = () => false, contractTitles = null, rateMinor = null, currency = 'USD' } = {}) {
  const weeks = groupByWeek(entries);
  if (!weeks.length) return '';
  const money = (minutes) => rateMinor ? new Intl.NumberFormat(undefined, { style: 'currency', currency }).format((Number(minutes) / 60) * Number(rateMinor) / 100) : '';
  return weeks.map((week) => `<section class="ts-week"><header><h3>Week of ${escapeHtml(weekLabel(week.start))}</h3><strong>${escapeHtml(formatDuration(week.minutes))}${rateMinor ? `<small>${escapeHtml(money(week.minutes))}</small>` : ''}</strong></header><ol class="ts-entries">${week.entries.map((entry) => {
    const editable = canEdit(entry);
    const edited = entry.edited_at ? `<span class="ts-chip ts-edited" title="Edited ${escapeHtml(new Date(entry.edited_at).toLocaleString())}">Edited${entry.original_minutes != null && Number(entry.original_minutes) !== Number(entry.minutes) ? ` · was ${escapeHtml(formatDuration(entry.original_minutes))}` : ''}</span>` : '';
    return `<li class="ts-entry" data-entry-id="${escapeHtml(entry.id)}" data-work-date="${escapeHtml(entry.work_date)}" data-minutes="${Number(entry.minutes) || 0}" data-source="${escapeHtml(entry.source || 'manual')}"><time datetime="${escapeHtml(entry.work_date)}">${escapeHtml(dayLabel(entry.work_date))}</time><div class="ts-entry-body">${contractTitles ? `<strong>${escapeHtml(contractTitles.get(entry.contract_id) || 'Contract')}</strong>` : ''}<p>${escapeHtml(entry.memo)}</p><div class="ts-chips"><span class="ts-chip">${entry.source === 'tracker' ? 'Tracked' : 'Manual'}</span>${edited}${entry.billable === false ? '<span class="ts-chip">Non-billable</span>' : ''}${entry.status === 'locked' ? '<span class="ts-chip">Invoiced</span>' : ''}</div></div><div class="ts-entry-hours"><strong>${escapeHtml(formatDuration(entry.minutes))}</strong>${editable ? `<div class="ts-entry-actions">${entry.source === 'tracker' ? '' : `<button type="button" class="ts-link" data-ts-edit="${escapeHtml(entry.id)}">Edit</button>`}<button type="button" class="ts-link danger" data-ts-delete="${escapeHtml(entry.id)}">Delete</button></div>` : ''}</div></li>`;
  }).join('')}</ol></section>`).join('');
}

/** Wires Edit (inline: date, hours, memo with Save/Cancel) and Delete on entries rendered above. */
export function bindTimesheetEntries(root, { supabase, entries, onChanged, showError }) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  root.querySelectorAll('[data-ts-edit]').forEach((button) => button.addEventListener('click', () => {
    const entry = byId.get(button.dataset.tsEdit);
    const row = button.closest('.ts-entry');
    if (!entry || !row || row.querySelector('form')) return;
    const original = row.innerHTML;
    row.classList.add('is-editing');
    row.innerHTML = `<form class="ts-edit-form" data-no-discard novalidate><label><span>Date</span><input type="date" name="workDate" max="${localDateValue()}" value="${escapeHtml(entry.work_date)}" required></label><label><span>Hours</span><input type="number" name="hours" min="0.25" max="24" step="0.25" inputmode="decimal" value="${(Number(entry.minutes) / 60).toFixed(2).replace(/\.?0+$/, '')}" required></label><label class="wide"><span>What you worked on</span><textarea name="memo" rows="2" maxlength="2000" required>${escapeHtml(entry.memo)}</textarea></label><div class="form-actions-row"><button type="button" class="ts-button" data-ts-cancel>Cancel</button><button type="submit" class="ts-button primary">Save changes</button></div></form>`;
    const form = row.querySelector('form');
    form.querySelector('input[name="hours"]').focus();
    form.querySelector('[data-ts-cancel]').addEventListener('click', () => { row.classList.remove('is-editing'); row.innerHTML = original; bindTimesheetEntries(row, { supabase, entries, onChanged, showError }); });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const values = { workDate: String(data.get('workDate') || ''), hours: String(data.get('hours') || ''), memo: String(data.get('memo') || '') };
      const errors = validateTimesheetEntry(values);
      if (Object.keys(errors).length) return showError(Object.values(errors)[0]);
      const save = form.querySelector('button[type=submit]');
      save.disabled = true;
      const { error } = await supabase.from('work_diary_entries')
        .update({ work_date: values.workDate, minutes: Math.round(Number(values.hours) * 60), memo: values.memo.trim() })
        .eq('id', entry.id).select('id').single();
      if (error) { save.disabled = false; return showError(timesheetError(error)); }
      await onChanged('Time updated. The client sees it marked as edited.');
    });
  }));
  root.querySelectorAll('[data-ts-delete]').forEach((button) => button.addEventListener('click', async () => {
    const entry = byId.get(button.dataset.tsDelete);
    if (!entry) return;
    const sure = await confirmDialog({ title: 'Delete this time entry?', message: `${formatDuration(entry.minutes)} on ${dayLabel(entry.work_date)} will be removed from the timesheet.`, confirmLabel: 'Delete entry', cancelLabel: 'Keep entry', tone: 'danger' });
    if (!sure) return;
    button.disabled = true;
    const { error } = await supabase.from('work_diary_entries').delete().eq('id', entry.id);
    if (error) { button.disabled = false; return showError(timesheetError(error)); }
    await onChanged('Time entry deleted.');
  }));
}

export function timesheetError(error) {
  const message = String(error?.message ?? error ?? '');
  if (/locked timesheet editing/i.test(message)) return 'The client has locked timesheet editing for this contract.';
  if (/re-timed/i.test(message)) return 'Tracked time cannot be changed. Delete it instead.';
  if (/future/i.test(message)) return 'Time cannot be dated in the future.';
  if (/24 hours/i.test(message)) return 'A day cannot have more than 24 hours of time.';
  if (/active contract|hourly contract/i.test(message)) return 'Time can only be recorded on your active hourly contracts.';
  if (/Only the client/i.test(message)) return 'Only the client can change these settings.';
  if (/network|fetch/i.test(message)) return 'The connection was interrupted. Please try again.';
  return 'That change could not be saved. Please try again.';
}
