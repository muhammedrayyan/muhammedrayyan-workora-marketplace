// Verified track record on freelancer profiles. The numbers come from
// freelancer_track_record() in the database and count only work completed
// on GoWorkora: nothing here is typed in by the freelancer. New freelancers
// are shown as new, never as a bad record.

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const TRACK_RECORD_NEW_LABEL = 'New — no verified history yet';

/** Plain-language facts, strongest first. Empty when there is no history. */
export function trackRecordFacts(record) {
  if (!record?.has_history) return [];
  const facts = [];
  const accepted = Number(record.milestones_accepted) || 0;
  if (accepted > 0) facts.push({ key: 'first_pass', value: `${record.first_pass_accepted} of ${accepted}`, label: `milestone${accepted === 1 ? '' : 's'} accepted on first submission` });
  if (Number(record.due_dated_milestones) > 0 && record.on_time_rate != null) facts.push({ key: 'on_time', value: `${record.on_time_rate}%`, label: `on time (${record.on_time} of ${plural(Number(record.due_dated_milestones), 'milestone')} with a due date)` });
  const checks = record.delivery_checks;
  if (checks && Number(checks.criteria_total) > 0) facts.push({ key: 'criteria', value: `${checks.criteria_met} of ${checks.criteria_total}`, label: `done-means items met in delivery checks (${plural(Number(checks.checked_submissions), 'submission')})` });
  facts.push({ key: 'completed', value: String(Number(record.completed_contracts) || 0), label: `completed contract${Number(record.completed_contracts) === 1 ? '' : 's'}` });
  if (Number(record.clients) > 0) facts.push({ key: 'repeat', value: String(Number(record.repeat_clients) || 0), label: `repeat client${Number(record.repeat_clients) === 1 ? '' : 's'} (of ${plural(Number(record.clients), 'client')})` });
  return facts;
}

export const TRACK_RECORD_METHOD = [
  'Counts only contracts and milestones completed on GoWorkora. Freelancers cannot edit these numbers.',
  'Accepted on first submission: the client approved the milestone without asking for changes.',
  'On time: the first version was submitted by the milestone’s due date.',
  'Delivery checks: the done-means items the automatic delivery check found met in submitted work.',
  'Repeat clients: clients who hired this freelancer for more than one contract.',
];

/**
 * Profile section. state: { signedIn, record, error }.
 * Signed-out visitors are asked to sign in; nothing is computed for them.
 */
export function trackRecordMarkup({ signedIn, record, error } = {}) {
  const heading = '<header><div><span>Checked by GoWorkora</span><h2>Verified track record</h2></div></header>';
  const method = `<details class="tr-method"><summary>How this is measured</summary><ul>${TRACK_RECORD_METHOD.map((line) => `<li>${esc(line)}</li>`).join('')}</ul></details>`;
  if (!signedIn) return `<section class="tr-section" aria-label="Verified track record">${heading}<p class="tr-muted">Sign in to see this freelancer’s verified track record on GoWorkora.</p></section>`;
  if (error || !record) return `<section class="tr-section" aria-label="Verified track record">${heading}<p class="tr-muted">The track record is not available right now.</p></section>`;
  const facts = trackRecordFacts(record);
  if (!facts.length) return `<section class="tr-section" aria-label="Verified track record">${heading}<p class="tr-new"><strong>${esc(TRACK_RECORD_NEW_LABEL)}</strong><span>This freelancer hasn’t completed work on GoWorkora yet. Numbers appear here after their first accepted milestone.</span></p>${method}</section>`;
  return `<section class="tr-section" aria-label="Verified track record">${heading}<ul class="tr-facts">${facts.map((fact) => `<li data-fact="${esc(fact.key)}"><strong>${esc(fact.value)}</strong><span>${esc(fact.label)}</span></li>`).join('')}</ul>${method}</section>`;
}
