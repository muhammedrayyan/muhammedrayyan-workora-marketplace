// Profile review detail, second pass: the large profile photo, full portfolio
// (with signed image links), work history and education with readable dates,
// a public-profile preview and "what changed since the last decision".
import { adminCanonicalPath, compactAdminValue, diffProfileSnapshots, formatDateRange } from './workflow.js?v=fl-pages-20261129';

const SAFE_URL = /^https?:\/\//i;

function safeHref(value) {
  const text = String(value || '').trim();
  return SAFE_URL.test(text) ? text : '';
}

// Loads the extras and signs the portfolio images (private bucket, reviewer
// read policy). Failure to load never blocks the decision panel.
export async function loadReviewExtras(supabase, userId) {
  const result = await supabase.rpc('admin_profile_review_extras', { p_user_id: userId });
  if (result.error || !result.data) return null;
  const extras = result.data;
  const paths = (extras.portfolio || []).map((item) => item.image_path).filter(Boolean);
  if (paths.length) {
    const signed = await supabase.storage.from('portfolio-assets').createSignedUrls(paths, 600);
    const byPath = new Map((signed.data || []).filter((entry) => entry?.signedUrl).map((entry) => [entry.path, entry.signedUrl]));
    extras.portfolio = extras.portfolio.map((item) => ({ ...item, image_url: byPath.get(item.image_path) || null }));
  }
  return extras;
}

export function portfolioMarkup(items = [], esc) {
  if (!items.length) return '<p class="admin-notes-empty">No portfolio projects.</p>';
  return `<ul class="admin-portfolio-grid">${items.map((item) => {
    const href = safeHref(item.project_url);
    return `<li class="admin-portfolio-item">
      ${item.image_url ? `<a href="${esc(item.image_url)}" target="_blank" rel="noopener noreferrer" class="admin-portfolio-image"><img src="${esc(item.image_url)}" alt="${esc(item.title)}" loading="lazy"></a>` : '<div class="admin-portfolio-image is-empty" aria-hidden="true">No image</div>'}
      <div>
        <h3>${esc(item.title)}${item.is_published === false ? ' <span class="admin-status neutral">Hidden</span>' : ''}</h3>
        ${item.description ? `<p>${esc(item.description)}</p>` : '<p class="admin-notes-empty">No description.</p>'}
        ${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${esc(href.replace(/^https?:\/\//i, '').slice(0, 60))} ↗</a>` : item.project_url ? `<small>Link not shown (not a web address): ${esc(item.project_url)}</small>` : ''}
      </div>
    </li>`;
  }).join('')}</ul>`;
}

export function experienceMarkup(extras, esc) {
  const work = extras?.work_history || [];
  const education = extras?.education || [];
  const workList = work.length ? `<ol class="admin-experience-list">${work.map((item) => `<li>
      <div><strong>${esc(item.title)}</strong><span>${esc(item.company)}</span></div>
      <time>${esc(formatDateRange(item.start_date, item.end_date, item.current))}</time>
      ${item.description ? `<p>${esc(item.description)}</p>` : ''}
    </li>`).join('')}</ol>` : '<p class="admin-notes-empty">No work history.</p>';
  const educationList = education.length ? `<ol class="admin-experience-list">${education.map((item) => `<li>
      <div><strong>${esc([item.qualification, item.field_of_study].filter(Boolean).join(', ') || 'Qualification')}</strong><span>${esc(item.institution)}</span></div>
      <time>${esc(formatDateRange(item.start_year, item.end_year))}</time>
    </li>`).join('')}</ol>` : '<p class="admin-notes-empty">No education.</p>';
  return `<h3 class="admin-subheading">Work history</h3>${workList}<h3 class="admin-subheading">Education</h3>${educationList}`;
}

function changeMarkup(change, esc) {
  if (change.kind === 'list') {
    return `<li><strong>${esc(change.label)}</strong>${change.added.length ? `<ul class="admin-diff-added">${change.added.map((item) => `<li><ins>+ ${esc(item)}</ins></li>`).join('')}</ul>` : ''}${change.removed.length ? `<ul class="admin-diff-removed">${change.removed.map((item) => `<li><del>− ${esc(item)}</del></li>`).join('')}</ul>` : ''}</li>`;
  }
  if (change.kind === 'reordered') return `<li><strong>${esc(change.label)}</strong> <small>reordered</small></li>`;
  return `<li><strong>${esc(change.label)}</strong><div class="admin-diff-values"><del>${esc(change.before || '(empty)')}</del><span aria-hidden="true">→</span><ins>${esc(change.after || '(empty)')}</ins></div></li>`;
}

export function diffMarkup(extras, esc) {
  const last = extras?.last_snapshot;
  if (!last) {
    return '<p class="admin-notes-empty">Changes are shown after the first review decision. This profile has not had one yet (or its last decision was made before changes were recorded).</p>';
  }
  const changes = diffProfileSnapshots(last.snapshot, extras.current_snapshot);
  const heading = `<p class="admin-diff-since">Compared with the profile when it was marked <strong>${esc(String(last.decision).replace(/_/g, ' '))}</strong> on ${esc(compactAdminValue(last.created_at))}${last.reviewer ? ` by ${esc(last.reviewer)}` : ''}.</p>`;
  if (!changes.length) return `${heading}<p class="admin-notes-empty">Nothing changed since that decision.</p>`;
  return `${heading}<ol class="admin-diff-list">${changes.map((change) => changeMarkup(change, esc)).join('')}</ol>`;
}

// A compact rendering of what clients will see once the profile is approved
// (the public page itself only exists after approval).
export function publicPreviewMarkup(detail, extras, esc) {
  const profile = detail.profile || {};
  const freelancer = detail.freelancer;
  const client = detail.client;
  const name = profile.display_name || `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || 'Member';
  const photo = detail.avatar_url ? `<img src="${esc(detail.avatar_url)}" alt="" class="admin-preview-photo">` : `<span class="admin-avatar large" aria-hidden="true">${esc(name.slice(0, 2).toUpperCase())}</span>`;
  const slug = extras?.public_slug;
  const publicLink = slug ? `<p class="admin-preview-link">Public address once approved: <a href="/find-talent/${esc(slug)}" target="_blank" rel="noopener noreferrer">/find-talent/${esc(slug)} ↗</a>${profile.review_status === 'approved' ? '' : ' <small>(shows “not found” until the profile is approved)</small>'}</p>` : '';
  const body = freelancer ? `
      <p class="admin-preview-title">${esc(freelancer.professional_title || 'No title yet')}</p>
      <p class="admin-preview-meta">${esc([freelancer.primary_category, [profile.city, profile.country_code].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</p>
      <p class="admin-preview-bio">${esc(freelancer.bio || '')}</p>
      ${(freelancer.skills || []).length ? `<ul class="admin-preview-skills">${freelancer.skills.map((skill) => `<li>${esc(skill)}</li>`).join('')}</ul>` : ''}
      ${(extras?.portfolio || []).filter((item) => item.is_published !== false).length ? `<p class="admin-preview-meta">${esc(String((extras.portfolio || []).filter((item) => item.is_published !== false).length))} portfolio projects</p>` : ''}`
    : client ? `<p class="admin-preview-title">${esc(client.independent_client ? 'Hiring as an individual' : client.company?.name || 'Company not added')}</p><p class="admin-preview-bio">${esc(client.company?.description || '')}</p>` : '';
  return `<div class="admin-public-preview"><div class="admin-preview-card">${photo}<div><h3>${esc(name)}</h3>${body}</div></div>${publicLink}</div>`;
}

export function reviewExtrasPanels(detail, extras, esc) {
  if (!extras) {
    return '<article class="admin-panel"><p class="admin-notes-empty">Portfolio, work history and the change history could not be loaded. Reload to try again.</p></article>';
  }
  const isFreelancer = Boolean(detail.freelancer);
  const resubmitted = Boolean(extras.last_snapshot);
  return `
    <article class="admin-panel admin-review-diff ${resubmitted ? 'is-resubmission' : ''}"><div class="admin-panel-heading"><div><span>Resubmission</span><h2>What changed since the last review</h2></div></div>${diffMarkup(extras, esc)}</article>
    ${isFreelancer ? `<article class="admin-panel"><div class="admin-panel-heading"><div><span>Proof of work</span><h2>Portfolio</h2></div><strong>${esc(String((extras.portfolio || []).length))}</strong></div>${portfolioMarkup(extras.portfolio || [], esc)}</article>
    <article class="admin-panel"><div class="admin-panel-heading"><div><span>Background</span><h2>Experience and education</h2></div></div>${experienceMarkup(extras, esc)}</article>` : ''}
    <details class="admin-panel admin-preview-panel"><summary>Preview public profile</summary>${publicPreviewMarkup(detail, extras, esc)}</details>
    <p class="admin-review-360-link"><a href="${esc(adminCanonicalPath('users', detail.profile.id))}" data-admin-route="${esc(adminCanonicalPath('users', detail.profile.id))}">Open this member's account record →</a></p>`;
}
