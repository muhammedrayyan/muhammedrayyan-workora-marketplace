// Client proposal ranking: tabs, match scores and the writing check.
// Scores come from rank_job_proposals (supabase/migrations/20261129140000_proposal_ranking.sql)
// through the assess-proposals function, which first adds the "tailored vs
// templated" signal for new or edited proposals. If the function is not
// available the page asks the database for the ranking directly, and if
// that fails too the proposals still show, just unranked. Free clients get
// the rule-based ranking (mode 'rules') plus an `upgrade` note: AI ranking is
// part of Pro.
import { upgradeHintMarkup } from '../../shared/plans.js?v=fl-pages-20261129';

const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');

export const TOP_MATCHES = 5;

export const CLIENT_PROPOSAL_TABS = Object.freeze([
  ['top', 'Top matches', 'The best-matched applicants for each task, with why.'],
  ['all', 'All', 'Every open proposal, best match first.'],
  ['shortlisted', 'Shortlisted', 'Applicants you shortlisted, are interviewing or hired.'],
  ['archived', 'Archived', 'Declined by you or withdrawn by the freelancer.'],
]);

const ARCHIVED = new Set(['rejected', 'withdrawn', 'declined', 'expired']);
const SHORTLISTED = new Set(['shortlisted', 'interview', 'accepted']);

export function clientProposalGroup(status) {
  if (ARCHIVED.has(status)) return 'archived';
  if (SHORTLISTED.has(status)) return 'shortlisted';
  return 'open';
}

const byScore = (ranks) => (a, b) => (ranks.get(b.id)?.score ?? -1) - (ranks.get(a.id)?.score ?? -1)
  || String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));

/** Proposals for a tab, best match first. Top matches = the best TOP_MATCHES still in play per job. */
export function proposalsForTab(tab, proposals, ranks = new Map()) {
  const sorted = [...proposals].sort(byScore(ranks));
  if (tab === 'archived') return sorted.filter((proposal) => clientProposalGroup(proposal.status) === 'archived');
  if (tab === 'shortlisted') return sorted.filter((proposal) => clientProposalGroup(proposal.status) === 'shortlisted');
  const live = sorted.filter((proposal) => clientProposalGroup(proposal.status) !== 'archived' && proposal.status !== 'accepted');
  if (tab === 'all') return sorted.filter((proposal) => clientProposalGroup(proposal.status) !== 'archived');
  const perJob = new Map();
  return live.filter((proposal) => {
    if (!ranks.has(proposal.id)) return false;
    const count = perJob.get(proposal.job_id) || 0;
    if (count >= TOP_MATCHES) return false;
    perJob.set(proposal.job_id, count + 1);
    return true;
  });
}

export function tabCounts(proposals, ranks) {
  return Object.fromEntries(CLIENT_PROPOSAL_TABS.map(([key]) => [key, proposalsForTab(key, proposals, ranks).length]));
}

/**
 * Ranks every job's proposals; returns Map(proposalId → rank), whether
 * anything was ranked, and the function's `upgrade` note when AI was skipped
 * because of the client's plan.
 */
export async function loadRankings(supabase, jobIds) {
  const ranks = new Map();
  let ranked = false;
  let upgrade = null;
  const queue = [...new Set(jobIds)];
  const worker = async () => {
    while (queue.length) {
      const jobId = queue.shift();
      let rows = null;
      try {
        const result = await supabase.functions.invoke('assess-proposals', { body: { jobId } });
        if (!result.error && Array.isArray(result.data?.ranking)) rows = result.data.ranking;
        if (!result.error && result.data?.upgrade && typeof result.data.upgrade === 'object') upgrade = result.data.upgrade;
      } catch { /* fall back below */ }
      if (!rows) {
        const fallback = await supabase.rpc('rank_job_proposals', { p_job_id: jobId });
        if (!fallback.error && Array.isArray(fallback.data)) rows = fallback.data;
      }
      if (!rows) continue;
      ranked = true;
      rows.forEach((row, index) => ranks.set(row.proposal_id, { ...row, position: index + 1, jobId }));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { ranks, ranked, upgrade };
}

/** "AI ranking is part of Pro — Upgrade", only when the ranking was made without AI because of the plan. */
export function rankingUpgradeMarkup(upgrade) {
  return upgradeHintMarkup(upgrade, 'AI ranking');
}

const SIGNAL_LABELS = { tailored: 'Written for this task', mixed: 'Partly tailored', templated: 'Looks templated' };

/** Match score, writing check and the reasons, for a proposal card. */
export function rankingMarkup(rank, { showPosition = false } = {}) {
  if (!rank) return '';
  const score = Math.max(0, Math.min(100, Number(rank.score) || 0));
  const band = score >= 75 ? 'strong' : score >= 55 ? 'good' : 'weak';
  const signal = rank.signal && SIGNAL_LABELS[rank.signal]
    ? `<span class="pr-signal" data-signal="${esc(rank.signal)}">${esc(SIGNAL_LABELS[rank.signal])}</span>`
    : '';
  const reasons = (Array.isArray(rank.reasons) ? rank.reasons : []).filter((reason) => !/^(Written for this (?:job|task)|Looks templated)$/.test(reason)).slice(0, 4);
  const signalReasons = Array.isArray(rank.signal_reasons) ? rank.signal_reasons.slice(0, 3) : [];
  return `<div class="pr-rank"><div class="pr-chips">${showPosition ? `<span class="pr-position">#${Number(rank.position) || 1}</span>` : ''}<span class="pr-match" data-band="${band}" title="How well this proposal matches your task">Match ${score}</span>${signal}</div>${reasons.length ? `<ul class="pr-reasons">${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>` : ''}${signalReasons.length ? `<details class="pr-why"><summary>Why “${esc(SIGNAL_LABELS[rank.signal] || 'this')}”?</summary><ul>${signalReasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul><p>${rank.signal_source === 'ai' ? 'Checked by Ora against your task post.' : 'Checked automatically against your task post.'} A hint about how specific the proposal is, not proof of who wrote it.</p></details>` : ''}</div>`;
}

export const RANKING_NOTE = 'Match compares each proposal with your task: skills, bid against your budget, experience level, screening answers, track record and how specific the proposal is. Use it to decide who to read first; the decision is always yours.';

export function tabsMarkup(active, counts) {
  return `<nav class="cw-tabs pr-tabs" role="tablist" aria-label="Proposal groups">${CLIENT_PROPOSAL_TABS.map(([key, label]) => `<button type="button" role="tab" id="wj-crtab-${key}" aria-controls="wj-client-proposals" aria-selected="${active === key}" tabindex="${active === key ? 0 : -1}" data-client-tab="${key}">${esc(label)}${counts[key] ? `<span>${counts[key]}</span>` : ''}</button>`).join('')}</nav>`;
}

export function bindTabs(onSelect) {
  const buttons = [...document.querySelectorAll('[data-client-tab]')];
  buttons.forEach((button, index) => {
    button.onclick = () => onSelect(button.dataset.clientTab);
    button.onkeydown = (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      onSelect(buttons[(index + step + buttons.length) % buttons.length].dataset.clientTab, true);
    };
  });
}
