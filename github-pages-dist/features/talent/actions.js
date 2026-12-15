// Client actions on a freelancer shared by Find Talent cards and the public
// talent profile page: save to the shortlist and invite to an open job.
import { safeTalentError } from './workflow.js?v=fl-pages-20261129';
import { safePublicDisplayName } from '../../shared/public-privacy.js?v=20260811';
import { loadClientCompanyAccess, scopeClientJobs } from '../../shared/client-access.js?v=20260823';

const esc = (value) => { const node = document.createElement('span'); node.textContent = value ?? ''; return node.innerHTML; };
const ACTIVE_PROPOSAL_STATUSES = ['submitted', 'viewed', 'shortlisted', 'interview', 'accepted'];

/** Open company jobs the signed-in client may invite talent to. */
export async function loadRecruitingJobs(supabase, userId, access) {
  if (!access?.canRecruit) return { data: [], error: null };
  const now = new Date().toISOString();
  return scopeClientJobs(supabase.from('jobs').select('id,title,status,application_deadline'), userId, access)
    .eq('status', 'published')
    .or(`application_deadline.is.null,application_deadline.gt.${now}`)
    .order('updated_at', { ascending: false });
}

/** Job ids the freelancer already applied to (only rows the client may read are returned). */
async function appliedJobIds(supabase, freelancerUserId, jobs) {
  if (!jobs.length) return new Set();
  const result = await supabase.from('proposals').select('job_id').eq('freelancer_user_id', freelancerUserId)
    .in('job_id', jobs.map((job) => job.id)).in('status', ACTIVE_PROPOSAL_STATUSES);
  return new Set((result.data || []).map((row) => row.job_id));
}

/**
 * Invitation dialog. Jobs the freelancer already applied to are listed but
 * disabled, and the database refuses them too.
 */
export async function openInviteDialog({ supabase, person, jobs, onSent }) {
  const name = safePublicDisplayName(person.display_name);
  const applied = await appliedJobIds(supabase, person.user_id, jobs);
  const available = jobs.filter((job) => !applied.has(job.id));
  const wrapper = document.createElement('div');
  wrapper.className = 'talent-dialog-backdrop';
  wrapper.innerHTML = `<section class="talent-dialog" role="dialog" aria-modal="true" aria-labelledby="wt-invite-title"><button class="talent-dialog-close" aria-label="Close">×</button><span>Personal invitation</span><h2 id="wt-invite-title">Invite ${esc(name)}</h2><p>Select an eligible task and add a personalized message.</p><form id="wt-invite-form"><label>Task<select id="wt-invite-job">${jobs.map((job) => `<option value="${esc(job.id)}" ${applied.has(job.id) ? 'disabled' : ''}>${esc(job.title)}${applied.has(job.id) ? ' — already applied' : ''}</option>`).join('')}</select></label>${applied.size ? `<p class="talent-notice">${esc(name)} already applied to ${applied.size === 1 ? 'one of your tasks' : `${applied.size} of your tasks`}. Review the proposal instead of inviting again.</p>` : ''}<label>Message<textarea id="wt-invite-message" minlength="20" maxlength="2000" required>Hi ${esc(name)}, I reviewed your GoWorkora profile and would like to invite you to consider this opportunity.</textarea></label><p class="talent-error" id="wt-invite-error" hidden></p><div><button type="button" id="wt-invite-cancel">Cancel</button><button class="btn btn-dark" ${available.length ? '' : 'disabled'}>Send invitation</button></div></form></section>`;
  document.body.append(wrapper);
  const select = wrapper.querySelector('#wt-invite-job');
  if (available.length) select.value = available[0].id;
  const close = () => wrapper.remove();
  wrapper.onclick = (event) => { if (event.target === wrapper) close(); };
  wrapper.querySelector('.talent-dialog-close').onclick = close;
  wrapper.querySelector('#wt-invite-cancel').onclick = close;
  wrapper.querySelector('form').onsubmit = async (event) => {
    event.preventDefault();
    const submit = event.submitter;
    const errorField = wrapper.querySelector('#wt-invite-error');
    if (applied.has(select.value)) {
      errorField.hidden = false;
      errorField.textContent = `${name} has already applied to this task. Review their proposal instead of sending an invitation.`;
      return;
    }
    submit.disabled = true;
    const result = await supabase.rpc('create_job_invitation', { p_job_id: select.value, p_freelancer_user_id: person.user_id, p_message: wrapper.querySelector('#wt-invite-message').value.trim() });
    if (result.error) {
      errorField.hidden = false;
      errorField.textContent = safeTalentError(result.error, 'The invitation could not be sent.');
      submit.disabled = false;
      return;
    }
    close();
    onSent?.(`Invitation sent to ${name}.`);
  };
}

export async function toggleSavedTalent(supabase, freelancerUserId, isSaved) {
  return isSaved
    ? supabase.rpc('unsave_freelancer', { p_freelancer_user_id: freelancerUserId })
    : supabase.rpc('save_freelancer', { p_freelancer_user_id: freelancerUserId, p_collection_name: 'Saved talent' });
}

/**
 * Save and Invite buttons for the public talent profile, shown to signed-in
 * clients whose company role can recruit. Renders nothing otherwise.
 */
export async function mountTalentProfileActions({ supabase, user, role, container, freelancerUserId, displayName }) {
  if (!container || !user || role !== 'client') return;
  let access;
  try { access = await loadClientCompanyAccess(supabase, user.id); } catch { return; }
  if (!access?.canRecruit) return;
  const [savedResult, jobsResult] = await Promise.all([
    supabase.from('saved_freelancers').select('freelancer_user_id').eq('freelancer_user_id', freelancerUserId).limit(1),
    loadRecruitingJobs(supabase, user.id, access),
  ]);
  let saved = Boolean(savedResult.data?.length);
  const jobs = jobsResult.data || [];
  const person = { user_id: freelancerUserId, display_name: displayName };
  const draw = (message = '') => {
    container.innerHTML = `<div class="talent-profile-actions"><button type="button" class="pe-button${saved ? ' saved' : ''}" id="wt-profile-save" aria-pressed="${saved}"><span aria-hidden="true">${saved ? '♥' : '♡'}</span> ${saved ? 'Saved' : 'Save'}</button><button type="button" class="pe-button" id="wt-profile-invite" ${jobs.length ? '' : 'disabled'} title="${jobs.length ? 'Invite this professional to one of your open tasks' : 'Publish an open task first'}">Invite to a task</button></div><p class="talent-profile-action-status" role="status" aria-live="polite">${esc(message)}</p>`;
    container.querySelector('#wt-profile-save').onclick = async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      const result = await toggleSavedTalent(supabase, freelancerUserId, saved);
      if (result.error) { button.disabled = false; draw(safeTalentError(result.error, 'Saved talent could not be updated.')); return; }
      saved = !saved;
      draw(saved ? 'Saved to your talent list.' : 'Removed from saved talent.');
    };
    container.querySelector('#wt-profile-invite').onclick = () => void openInviteDialog({ supabase, person, jobs, onSent: (text) => draw(text) });
  };
  draw(jobs.length ? '' : 'Publish an open task to invite this professional.');
}
