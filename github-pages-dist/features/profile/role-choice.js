// First step after a new email is verified: choose Freelancer or Client.
// The choice is saved by the choose_account_role RPC, which accepts it once,
// only for a verified identity without a profile, and never assigns admin.

const ROLE_OPTIONS = [
  {
    role: 'freelancer',
    title: 'I’m a freelancer',
    body: 'Find work, send proposals and get paid for your skills.',
    detail: '5 short steps · about 8 minutes',
  },
  {
    role: 'client',
    title: 'I’m hiring',
    body: 'Post tasks, invite freelancers and manage contracts in one place.',
    detail: '4 short steps · about 4 minutes',
  },
];

const COMPANY_ROLE_LABELS = { admin: 'Company administrator', hiring_manager: 'Hiring manager', recruiter: 'Recruiter', viewer: 'Viewer', billing: 'Billing', member: 'Member' };

// Company invitations waiting for this verified email (QA N-3). Joining picks
// the client account type and accepts in one step; declining keeps the normal flow.
function companyInvitesMarkup(invites, busy, escape) {
  if (!invites.length) return '';
  return `<section class="role-choice-company-invites" aria-label="Company invitations">${invites.map((invite) => `<article data-company-invite="${escape(invite.id)}">
    <div><strong>You’ve been invited to join ${escape(invite.company_name)} as ${escape(COMPANY_ROLE_LABELS[invite.role] || 'a member')}</strong>
    <span>${escape(invite.invited_by_name)} invited you. Joining sets you up as a client in their company workspace.</span></div>
    <div class="role-choice-invite-actions"><button class="btn btn-lime" type="button" data-company-invite-join ${busy ? 'disabled' : ''}>Join ${escape(invite.company_name)}</button><button class="btn btn-outline" type="button" data-company-invite-decline ${busy ? 'disabled' : ''}>Decline</button></div>
  </article>`).join('')}<p class="role-choice-note">Not what you expected? Decline and choose how you’ll use GoWorkora below.</p></section>`;
}

/** Chooses the client account type, then accepts the invitation. */
export async function joinInvitedCompany(supabase, invitationId) {
  const chosen = await supabase.rpc('choose_account_role', { p_role: 'client' });
  if (chosen.error) {
    return { error: /already been chosen/i.test(chosen.error.message || '') ? 'Your account type is already set. Refresh the page to continue.' : 'We couldn’t set up your client account. Check your connection and try again.' };
  }
  const joined = await supabase.rpc('respond_company_invitation', { p_invitation_id: invitationId, p_accept: true });
  return { error: '', joined: !joined.error };
}

// invite: trusted markup from inviteBannerMarkup (shared/founding-beta.js), or ''.
export function roleChoiceMarkup({ selectedRole = '', busy = false, error = '', email = '', escape, invite = '', companyInvites = [] }) {
  return `<section class="role-choice" aria-labelledby="role-choice-title">
    <span class="role-choice-kicker">Email verified${email ? ` · ${escape(email)}` : ''}</span>
    <h1 id="role-choice-title">How will you use GoWorkora?</h1>
    <p class="role-choice-intro">Choose one to set up your profile. Your progress is saved after every step, so you can finish later.</p>
    ${invite}
    ${companyInvitesMarkup(companyInvites, busy, escape)}
    <form id="role-choice-form" class="role-choice-form">
      <fieldset ${busy ? 'disabled' : ''}>
        <legend class="sr-only">Account type</legend>
        <div class="role-choice-options">
          ${ROLE_OPTIONS.map((option) => `<label class="role-choice-option ${selectedRole === option.role ? 'selected' : ''}">
            <input type="radio" name="role" value="${option.role}" ${selectedRole === option.role ? 'checked' : ''}>
            <span class="role-choice-mark" aria-hidden="true">${option.role === 'client' ? 'C' : 'F'}</span>
            <strong>${escape(option.title)}</strong>
            <span>${escape(option.body)}</span>
            <small>${escape(option.detail)}</small>
          </label>`).join('')}
        </div>
      </fieldset>
      <p class="role-choice-note">You can’t switch account type later, so pick the one that fits how you’ll mostly use GoWorkora.</p>
      ${error ? `<p class="role-choice-error" role="alert">${escape(error)}</p>` : ''}
      <div class="role-choice-actions">
        <button class="btn btn-lime" type="submit" ${busy || !selectedRole ? 'disabled' : ''}>${busy ? 'Saving…' : selectedRole ? `Continue as ${selectedRole === 'client' ? 'a client' : 'a freelancer'}` : 'Choose an option to continue'}</button>
        <button class="role-choice-signout" type="button" data-role-choice-signout>Sign out</button>
      </div>
    </form>
  </section>`;
}

export function bindRoleChoice(root, { onSelect, onSubmit, onSignOut, onJoinCompany, onDeclineCompany }) {
  root.querySelectorAll('[data-company-invite]').forEach((row) => {
    row.querySelector('[data-company-invite-join]')?.addEventListener('click', () => onJoinCompany?.(row.dataset.companyInvite));
    row.querySelector('[data-company-invite-decline]')?.addEventListener('click', () => onDeclineCompany?.(row.dataset.companyInvite));
  });
  root.querySelectorAll('#role-choice-form input[name="role"]').forEach((input) => {
    input.addEventListener('change', () => onSelect(input.value));
  });
  root.querySelector('#role-choice-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const role = new FormData(event.currentTarget).get('role');
    onSubmit(role === 'client' || role === 'freelancer' ? role : '');
  });
  root.querySelector('[data-role-choice-signout]')?.addEventListener('click', () => onSignOut());
}
