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
    body: 'Post jobs, invite freelancers and manage contracts in one place.',
    detail: '4 short steps · about 4 minutes',
  },
];

// invite: trusted markup from inviteBannerMarkup (shared/founding-beta.js), or ''.
export function roleChoiceMarkup({ selectedRole = '', busy = false, error = '', email = '', escape, invite = '' }) {
  return `<section class="role-choice" aria-labelledby="role-choice-title">
    <span class="role-choice-kicker">Email verified${email ? ` · ${escape(email)}` : ''}</span>
    <h1 id="role-choice-title">How will you use GoWorkora?</h1>
    <p class="role-choice-intro">Choose one to set up your profile. Your progress is saved after every step, so you can finish later.</p>
    ${invite}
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

export function bindRoleChoice(root, { onSelect, onSubmit, onSignOut }) {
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
