// "What happens next" on a contract: the one thing that needs this person now,
// or who the contract is waiting on. Shown at the top of the contract page so a
// first-time client or freelancer never has to work out the next move from the
// milestone list. Pure: it reads the same milestone statuses the actions use.
import { canCompleteContract } from './workflow.js?v=fl-pages-20261129';
import { canAgreeCriteria, fundingGate } from './verified-delivery.js?v=fl-pages-20261129';

const OPEN_CONTRACT = new Set(['pending_funding', 'active', 'paused']);
const IN_WORK = new Set(['funded', 'in_progress', 'revision_requested']);

const find = (milestones, test) => milestones.find(test) || null;
const step = (tone, title, body, extra = {}) => ({ tone, title, body, tab: null, milestoneId: null, actionLabel: '', ...extra });
const goTo = (milestone, actionLabel) => ({ tab: 'milestones', milestoneId: milestone.id, actionLabel });

/**
 * @param {{ contract: object, milestones?: object[], role: string, names?: { client?: string, freelancer?: string } }} input
 * @returns {null | { tone: 'action' | 'waiting' | 'done', title: string, body: string, tab: string | null, milestoneId: string | null, actionLabel: string }}
 *   tone "action" means this person has something to do; "waiting" means the other side does.
 */
export function contractNextStep({ contract, milestones = [], role, names = {} }) {
  if (!contract || !['client', 'freelancer'].includes(role)) return null;
  // A dispute has its own banner; finished contracts show the review button.
  if (!OPEN_CONTRACT.has(contract.status)) return null;
  const client = names.client || 'The client';
  const freelancer = names.freelancer || 'The freelancer';
  const rows = (Array.isArray(milestones) ? milestones : []).filter((item) => item && item.status !== 'cancelled');
  if (contract.status === 'paused') {
    return role === 'client'
      ? step('action', 'This contract is paused', 'Nothing can be funded, submitted or released while it is paused. Choose Resume contract when the work should continue.')
      : step('waiting', 'This contract is paused', `${client} paused the work. You can still message each other; milestone actions return when it is resumed.`);
  }
  if (contract.contract_type === 'hourly' && !rows.length) {
    return role === 'freelancer'
      ? step('action', 'Record your time as you work', `Add your hours on the Timesheet tab. ${client} sees every entry and pays for the time each week.`, { tab: 'timesheet', actionLabel: 'Open timesheet' })
      : step('waiting', `${freelancer} records time as they work`, 'Every entry appears on the Timesheet tab. Check it each week; you can message them about any entry.', { tab: 'timesheet', actionLabel: 'Open timesheet' });
  }
  if (role === 'client') {
    const review = find(rows, (item) => item.status === 'submitted');
    if (review) return step('action', `Review “${review.title}”`, `${freelancer} submitted this milestone. Approve the work to move to payment, or ask for changes.`, goTo(review, 'Review the work'));
    const release = find(rows, (item) => item.status === 'approved' && item.funding_source === 'verified');
    if (release) return step('action', `Release payment for “${release.title}”`, 'You approved this work. Releasing pays the freelancer from the funds already held for this milestone.', goTo(release, 'Go to payment'));
    const fund = find(rows, (item) => item.status === 'awaiting_funding' && item.funding_source === 'unfunded');
    if (fund) return step('action', `Fund “${fund.title}”`, `${freelancer} can start as soon as this milestone is funded. The money is held safely and only released when you approve the work.`, goTo(fund, 'Review and fund'));
    const draft = find(rows, (item) => item.status === 'draft');
    if (draft) {
      const gate = fundingGate(draft);
      return gate.blocked
        ? step('waiting', `Waiting for ${freelancer} to agree “${draft.title}”`, 'They need to agree to the definition of done before you can request funding. You will be notified when they do.', goTo(draft, 'View milestone'))
        : step('action', `Request funding for “${draft.title}”`, 'This milestone is still a draft. Check the amount, due date and definition of done, then request funding.', goTo(draft, 'Open milestone'));
    }
    const working = find(rows, (item) => IN_WORK.has(item.status));
    if (working) return step('waiting', `${freelancer} is working on “${working.title}”`, 'Follow progress on the work board. You will be notified when the work is submitted for your review.', { tab: 'board', actionLabel: 'Open work board' });
    if (!rows.length) return step('action', 'Add your first milestone', 'Split the work into milestones, each with an amount, a due date and what “done” means. The freelancer starts once one is funded.', { tab: 'milestones', actionLabel: 'Add a milestone' });
    if (canCompleteContract(contract, role, rows)) return step('done', 'Every milestone is finished', 'Complete the contract to close it and leave a review, or add another milestone if there is more work.');
    return null;
  }
  const revise = find(rows, (item) => item.status === 'revision_requested' && contract.status === 'active');
  if (revise) return step('action', `Revise “${revise.title}”`, `${client} asked for changes. Read their note, update the work and submit the revised version.`, goTo(revise, 'See the changes asked for'));
  const agree = find(rows, (item) => canAgreeCriteria(item, role, contract));
  if (agree) return step('action', `Agree the definition of done for “${agree.title}”`, `${client} cannot fund this milestone until you agree what “done” means. Read the checklist and agree, or message them to change it.`, goTo(agree, 'Read the checklist'));
  const start = find(rows, (item) => item.status === 'funded' && contract.status === 'active');
  if (start) return step('action', `Start “${start.title}”`, 'This milestone is funded, so the money is held for you. Mark it started and move its to-dos along as you work.', goTo(start, 'Open milestone'));
  const submit = find(rows, (item) => item.status === 'in_progress' && contract.status === 'active');
  if (submit) return step('action', `Submit “${submit.title}” when it is ready`, `Upload your files and a short note. ${client} then approves the work and releases payment.`, goTo(submit, 'Go to submission'));
  const inReview = find(rows, (item) => item.status === 'submitted');
  if (inReview) return step('waiting', `${client} is reviewing “${inReview.title}”`, 'You will be notified when they approve it or ask for changes. You can still replace the files until they review.', goTo(inReview, 'View submission'));
  const awaiting = find(rows, (item) => ['draft', 'awaiting_funding'].includes(item.status));
  if (awaiting) return step('waiting', `Waiting for ${client} to fund “${awaiting.title}”`, 'Please don’t start this milestone until it is funded. You will be notified as soon as the money is held.', goTo(awaiting, 'View milestone'));
  if (!rows.length) return step('waiting', `Waiting for ${client} to add milestones`, 'Milestones set out the work, amounts and due dates. You can message them to agree the plan.');
  return null;
}
