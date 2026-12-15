import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  authenticatedUser,
  corsHeaders,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requirePost,
  requireMfaSession,
  requireProfileRole,
  serviceClient,
  type ServiceClient,
} from "../_shared/workora.ts";
import { aiEntitlement, requireAi } from "../_shared/ai-entitlements.ts";
import {
  ASSISTANT_MODEL,
  type CatalogSkill,
  type Draft,
  DRAFT_SCHEMA,
  DRAFT_SYSTEM,
  draftPrompt,
  MAX_FOLLOW_UP_ROUNDS,
  normaliseDraft,
  rulesDraft,
} from "../_shared/hiring-assistant.ts";
import { detectProjectType, estimateBudget, parseQuantity } from "../_shared/job-brief.ts";
import { searchHelp } from "../_shared/ora-knowledge.ts";
import { catalogEntry, changeLines, checkArgs, type CatalogEntry, findActions, type Role } from "../_shared/ora-catalog.ts";
import {
  type Applicant,
  type AttentionItem,
  assistantHref,
  budgetText,
  type Card,
  choicesCard,
  claudeTools,
  clientAsked,
  type ConfirmFacts,
  confirmCard,
  confirmReply,
  contextRefs,
  contractHref,
  conversationHref,
  conversationTitle,
  disputeHref,
  downstreamKey,
  type DraftPurpose,
  DRAFT_PURPOSES,
  draftMessageText,
  draftToJobParams,
  editHref,
  isDeictic,
  isUuid,
  MAX_MESSAGE,
  MAX_TOOL_ROUNDS,
  memoryNote,
  MILESTONE_LABELS,
  MODE_LABELS,
  money,
  moneyMinor,
  type OraContext,
  type OraMemory,
  ORA_FEATURE,
  ORA_FLAG,
  ORA_SYSTEM,
  ORA_SYSTEM_ADMIN,
  ORA_SYSTEM_FREELANCER,
  overviewReply,
  periodFor,
  isPeriodKey,
  compareSpendLine,
  activityCounts,
  activityReply,
  aheadPeriod,
  breakdownReply,
  breakdownRows,
  MEASURES,
  periodChips,
  periodWhen,
  upcomingReply,
  type LongTerm,
  longTermNote,
  matchScore,
  NO_LONG_TERM,
  sanitiseLongTerm,
  planIntent,
  searchReply,
  searchScore,
  searchTerms,
  type SearchHit,
  stepLabel,
  rankHits,
  SEARCH_RANK,
  recordAnswer,
  settleAnswer,
  priceAdvice,
  profileHref,
  proposalHref,
  proposalsHref,
  purposeFromText,
  rankApplicants,
  rankReply,
  resolveEntity,
  retryMessage,
  sanitiseContext,
  sanitiseMemory,
  spendingByContract,
  spendingReply,
  spendingTotals,
  TASK_LABELS,
  taskHref,
  titleFor,
  TOOL_BY_NAME,
  type Transaction,
  usd,
} from "../_shared/ora.ts";

// Ask Ora: the private account assistant for clients. Actions:
//   send   { conversationId?, message, display?, context?, stream?, replaceLast? }
//          -> { conversationId, title, message: { id, role:'assistant', content, cards, source, created_at }, pendingAction? }
//          `display` is what the client saw on the button they pressed (a
//          choice chip's short label); it is stored as their message, while
//          `message` (the precise request) is only used to answer.
//          `replaceLast` removes the conversation's last exchange first
//          (regenerate, or edit the last message) and cancels any
//          confirmation that exchange left pending.
//          With `stream: true` the reply is a text/event-stream instead:
//            meta {conversationId, title}, delta {text}..., cards {cards},
//            pending {pendingAction}, done {conversationId, title, message, pendingAction, mode, stopped},
//            error {code, message}.
//          When the client disconnects (Stop), whatever text was finished is stored.
//   confirm { actionId, idempotencyKey } -> { status, message, cards?, redirectUrl?, actionId }
//   cancel  { actionId }                 -> { status:'cancelled', message }
//   delete_conversation { conversationId } -> { deleted: true }
//   clear_history {}                      -> { deleted: <count> }
// context = { path?, taskId?, contractId? }: the page the client is on, so
// "this task" / "this contract" can be resolved.
//
// History is read by the panel directly through row level security (owner
// only, never in an admin view-as session):
//   public.ora_conversations (id, user_id, title, state jsonb, created_at, updated_at)
//   public.ora_messages (id, conversation_id, user_id, role 'user'|'assistant', content, cards jsonb[], source 'ai'|'rules', created_at)
//   public.ora_actions (id, conversation_id, user_id, kind, summary, payload, status
//       pending|confirmed|done|failed|cancelled|expired, result, expires_at, created_at, decided_at)
// ora_conversations.state is the conversation's memory (the task, contract,
// milestone, freelancer and applicant list it was last about) so follow-ups
// like "fund it" or "the second one" resolve; see OraMemory in _shared/ora.ts.
// A client may also delete their own ora_conversations rows directly (the
// delete cascades); delete_conversation / clear_history do the same here.
//
// Privacy: every read of the client's data goes through a Supabase client
// made with the caller's own token (asClient), so the database's row level
// security decides what Ora sees, exactly as on the web pages. The service
// client is used only for Ora's own tables, ai_requests logging and the
// hiring-assistant thread a drafted task is kept in, always filtered by the
// caller's id. Anything that moves money, and irreversible changes, only
// becomes a pending ora_actions row; a separate confirm from the owner runs it
// once (claim_ora_action), through the same RPCs and payment functions the web
// app calls. Actions whose person or item came from conversation memory ("hire
// her", "shortlist the second one") always wait for confirmation too. Claude
// answers when ANTHROPIC_API_KEY is set and the daily allowance is not used
// up; the rule-based router answers otherwise (or when Claude fails), and both
// call the same tools below.

const DAILY_MESSAGES = 300;
const DAILY_AI_CALLS = 450;
const HISTORY_TURNS = 12;
// The rules path streams its finished text a couple of words at a time, with
// only a tiny yield between pieces so the panel can paint them.
const RULES_DELTA_WORDS = 2;
const RULES_DELTA_YIELD_MS = 15;
const dayAgo = () => new Date(Date.now() - 86_400_000).toISOString();
const SAFE_DB_CODES = new Set(["P0001", "P0002", "23514", "42501", "23505", "22023"]);

type Body = { action?: string; conversationId?: string; message?: string; display?: string; context?: unknown; actionId?: string; idempotencyKey?: string; stream?: boolean; replaceLast?: boolean };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- database rows: the client is not generated with table types for this project
type Row = Record<string, any>;
type PendingAction = { id: string; kind: string; summary: string; expiresAt: string };
type ToolOutput = { summary: string; cards: Card[]; data?: unknown; pendingAction?: PendingAction };
type Prepared = { title: string; lines: { label: string; value: string }[]; amount?: number | null; payload: Row; summary: string; facts: ConfirmFacts };
type RunResult = { summary: string; cards: Card[]; redirectUrl?: string };
type Emit = (event: string, data: unknown) => void;

/** The client needs to pick one: becomes a reply with a choice card, not an error. */
// Two tasks with one title get told apart in choice chips by when they were posted.
const sameTitle = (tasks: Row[], task: Row) => tasks.filter((item) => item.title === task.title).length > 1;
const postedOn = (task: Row) => new Date(String(task.published_at || task.created_at)).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });

class NeedsChoice extends Error {
  constructor(readonly reply: string, readonly cards: Card[] = []) { super(reply); }
}

const plain = (error: { code?: string; message?: string } | null | undefined, fallback: string) =>
  error && SAFE_DB_CODES.has(String(error.code)) && error.message && error.message.length < 240 ? `${fallback} ${error.message.replace(/\.?$/, ".")}` : fallback;
const nameOf = (row: Row | undefined) => String(row?.display_name || row?.other_display_name || "").trim();
const bold = (value: string) => `**${String(value).replace(/\*/g, "")}**`;
const firstOf = (name: string) => String(name || "").trim().split(/\s+/)[0] || "them";
const shortDate = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");
const LIVE_PROPOSAL = (row: Row) => !["withdrawn", "rejected", "draft"].includes(row.status);
// Still in the running: not yet hired, declined or withdrawn.
const OPEN_PROPOSAL = (row: Row) => ["submitted", "viewed", "shortlisted", "interview"].includes(row.status);

// ---------------------------------------------------------------------------
// The client's account, read lazily with their own token.
// ---------------------------------------------------------------------------
class Account {
  private cache = new Map<string, Promise<unknown>>();
  // The tool being run and its input, so a choice chip can repeat the request naming the pick.
  tool = "";
  input: Row = {};
  // The first tool this turn used (names a new conversation).
  firstTool = "";
  firstInput: Row = {};
  // The request's person or item came from conversation memory ("hire her").
  viaMemory = false;
  // Who Ora is helping: a client gets every tool, a freelancer the shared ones plus their catalog.
  role: Role = "client";
  // Admin Ora: the admin's permission keys (the actions check them again).
  permissions?: Set<string>;
  memory: OraMemory;
  // Earlier chats and saved notes (read each turn, never stored in this chat's state).
  longTerm: LongTerm = NO_LONG_TERM;
  // Shows the client what is being looked up ("Checking milestone due dates this week").
  step: (label: string) => void = () => {};
  constructor(readonly db: SupabaseClient, readonly service: ServiceClient, readonly userId: string, readonly context: OraContext, readonly message: string, readonly authorization: string, memory: OraMemory = {}) {
    this.memory = memory;
  }
  retry(overrides: Row) { return retryMessage(this.tool, { ...this.input, ...overrides }); }
  remember(patch: Partial<OraMemory>) { this.memory = { ...this.memory, ...patch }; }

  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (!this.cache.has(key)) this.cache.set(key, load());
    return this.cache.get(key)! as Promise<T>;
  }
  forget(...keys: string[]) { keys.forEach((key) => this.cache.delete(key)); }

  private async rows(query: PromiseLike<{ data: unknown; error: unknown }>) {
    const result = await query;
    if (result.error) throw result.error;
    return (result.data || []) as Row[];
  }

  companyId() {
    return this.once("company", async () => {
      const result = await this.db.from("client_profiles").select("company_id").eq("user_id", this.userId).maybeSingle();
      return (result.data?.company_id as string | null) || null;
    });
  }
  private async managed(column = "client_user_id") {
    const companyId = await this.companyId();
    return companyId ? `${column}.eq.${this.userId},company_id.eq.${companyId}` : `${column}.eq.${this.userId}`;
  }

  tasks() {
    return this.once("tasks", async () => this.rows(this.db.from("jobs")
      .select("id, title, slug, status, engagement_type, budget_min_minor, budget_max_minor, hourly_min_minor, hourly_max_minor, published_at, updated_at, created_at")
      .or(await this.managed()).order("updated_at", { ascending: false }).limit(200)));
  }
  proposals() {
    return this.once("proposals", async () => {
      const ids = (await this.tasks()).map((task) => task.id);
      return ids.length ? this.rows(this.db.from("proposals").select("id, job_id, freelancer_user_id, status, proposed_rate_minor, proposed_budget_minor, submitted_at, updated_at")
        .in("job_id", ids).neq("status", "draft").order("submitted_at", { ascending: false }).limit(500)) : [];
    });
  }
  contracts() {
    return this.once("contracts", async () => this.rows(this.db.from("contracts")
      .select("id, title, status, contract_type, job_id, proposal_id, freelancer_user_id, total_value_minor, hourly_rate_minor, currency, created_at, updated_at")
      .or(await this.managed()).order("updated_at", { ascending: false }).limit(200)));
  }
  milestones() {
    return this.once("milestones", async () => {
      const ids = (await this.contracts()).map((contract) => contract.id);
      return ids.length ? this.rows(this.db.from("milestones").select("id, contract_id, title, status, amount_minor, due_at, sequence, submitted_at, funded_at, released_at, updated_at")
        .in("contract_id", ids).order("sequence")) : [];
    });
  }
  conversations() {
    return this.once("conversations", async () => this.rows(this.db.rpc("list_user_conversations", { p_limit: 100, p_offset: 0 })));
  }
  transactions() {
    return this.once("transactions", async () => this.rows(this.db.from("payment_transactions")
      .select("id, contract_id, milestone_id, transaction_type, status, amount_minor, platform_fee_minor, stripe_fee_minor, currency, created_at, processed_at")
      .or(`payer_user_id.eq.${this.userId},and(payee_user_id.eq.${this.userId},transaction_type.eq.refund)`)
      .order("created_at", { ascending: false }).limit(1000)));
  }
  /** Public profile facts only (the same view Find talent reads). */
  async people(ids: string[]) {
    const wanted = [...new Set(ids.filter(isUuid))];
    const map = new Map<string, Row>();
    if (!wanted.length) return map;
    const rows = await this.rows(this.db.from("freelancer_public_profiles")
      .select("user_id, display_name, professional_title, profile_slug, hourly_rate_minor, average_rating, completed_contracts_count, years_experience, experience_level, availability_status, public_location, is_verified")
      .in("user_id", wanted));
    rows.forEach((row) => map.set(row.user_id, row));
    // Contract partners who are no longer listed publicly keep the name the inbox shows.
    for (const conversation of await this.conversations()) {
      if (conversation.other_user_id && wanted.includes(conversation.other_user_id) && !map.has(conversation.other_user_id)) {
        map.set(conversation.other_user_id, { user_id: conversation.other_user_id, display_name: conversation.other_display_name });
      }
    }
    return map;
  }

  // -- Resolution ------------------------------------------------------------
  async task(query: unknown, { purpose = "" } = {}) {
    const tasks = await this.tasks();
    const refs = contextRefs(this.context);
    // "This task": the page the client is on, else the task the conversation is about.
    const contextTask = refs.taskId || tasks.find((task) => task.slug === refs.taskSlug)?.id || (isDeictic(query) ? this.memory.task?.id || "" : "");
    if (query === "latest_draft") {
      const draft = tasks.find((task) => task.status === "draft");
      if (!draft) throw new NeedsChoice("You don't have any draft tasks. Describe the work and I'll draft one.", []);
      return draft;
    }
    let pool = purpose === "publish" ? tasks.filter((task) => task.status === "draft") : purpose === "applicants" ? tasks.filter((task) => task.status !== "draft") : tasks;
    if (purpose === "applicants") {
      // Tasks with live applicants first; "this task" off a task page means one of those.
      const live = new Set((await this.proposals()).filter(OPEN_PROPOSAL).map((row) => row.job_id));
      pool = isDeictic(query) && !contextTask ? pool.filter((task) => live.has(task.id)) : [...pool.filter((task) => live.has(task.id)), ...pool.filter((task) => !live.has(task.id))];
    }
    // "My latest task" means the one created most recently, whatever else came first.
    if (/\b(latest|newest|most recent|recent|last)\b/i.test(String(query ?? ""))) pool = [...pool].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const found = resolveEntity(query, isDeictic(query) && !contextTask ? pool.filter((task) => ["published", "draft", "paused"].includes(task.status)) : pool, (task) => task.title, { contextId: contextTask });
    if (found.status === "found") return found.item;
    if (found.status === "ambiguous") {
      throw new NeedsChoice("Which task do you mean?", [choicesCard("Which task?", found.options.map((task) => ({ label: `${task.title} (${TASK_LABELS[task.status] || task.status}${sameTitle(found.options, task) ? ` · posted ${postedOn(task)}` : ""})`, message: this.retry({ task: sameTitle(found.options, task) ? task.id : task.title }) })))]);
    }
    throw new NeedsChoice(tasks.length ? `I couldn't find a task called “${String(query).slice(0, 80)}”. Here are your most recent ones:` : "You don't have any tasks yet. Tell me what you need and I'll draft one.", tasks.length ? [choicesCard("Your recent tasks:", tasks.slice(0, 6).map((task) => ({ label: task.title, message: `Tell me about the task ${task.title}` })))] : []);
  }

  async contractLabel(contract: Row) {
    const people = await this.people([contract.freelancer_user_id]);
    const name = nameOf(people.get(contract.freelancer_user_id));
    return name ? `${contract.title} with ${name}` : contract.title;
  }
  async freelancerName(contract: Row) {
    return nameOf((await this.people([contract.freelancer_user_id])).get(contract.freelancer_user_id));
  }
  /** "This contract": the page the client is on, else the contract the conversation is about. */
  contextContract() {
    return contextRefs(this.context).contractId || this.memory.contract?.id || "";
  }

  async contract(query: unknown) {
    const contracts = await this.contracts();
    const people = await this.people(contracts.map((row) => row.freelancer_user_id));
    const label = (row: Row) => `${row.title} ${nameOf(people.get(row.freelancer_user_id))}`;
    const contextId = this.contextContract();
    const pool = isDeictic(query) && !contextId ? contracts.filter((row) => ["active", "pending_funding", "paused", "disputed"].includes(row.status)) : contracts;
    const found = resolveEntity(String(query ?? "").replace(/\bcontract\b/gi, ""), pool, label, { contextId });
    if (found.status === "found") return found.item;
    if (found.status === "ambiguous") {
      throw new NeedsChoice("Which contract do you mean?", [choicesCard("Which contract?", found.options.map((row) => ({ label: `${row.title}${nameOf(people.get(row.freelancer_user_id)) ? ` · ${nameOf(people.get(row.freelancer_user_id))}` : ""}`, message: this.retry({ contract: `${row.title}${nameOf(people.get(row.freelancer_user_id)) ? ` with ${nameOf(people.get(row.freelancer_user_id))}` : ""}` }) })))]);
    }
    throw new NeedsChoice(contracts.length ? `I couldn't find a contract matching “${String(query).slice(0, 80)}”.` : "You don't have any contracts yet.", []);
  }

  /** A milestone by name or "next" for a purpose (fund / release / revise), across the right contracts. */
  async milestone(contractQuery: unknown, milestoneQuery: unknown, purpose: "fund" | "release" | "revise" | "any") {
    const wanted: Record<string, string[]> = { fund: ["awaiting_funding", "draft"], release: ["submitted", "approved"], revise: ["submitted"], any: Object.keys(MILESTONE_LABELS) };
    const contracts = isDeictic(contractQuery) && !this.contextContract()
      ? (await this.contracts()).filter((row) => ["active", "pending_funding", "paused"].includes(row.status))
      : [await this.contract(contractQuery)];
    const ids = contracts.map((row) => row.id);
    const all = (await this.milestones()).filter((row) => ids.includes(row.contract_id));
    const next = !milestoneQuery || /^(next|it|this|the milestone|milestone|payment|work)?$/i.test(String(milestoneQuery).trim());
    let candidates: Row[];
    if (next) {
      // In order: the first milestone in the right state on each contract.
      candidates = contracts.map((contract) => {
        const own = all.filter((row) => row.contract_id === contract.id);
        for (const status of wanted[purpose]) { const hit = own.find((row) => row.status === status); if (hit) return hit; }
        return null;
      }).filter((row): row is Row => Boolean(row));
    } else {
      const found = resolveEntity(milestoneQuery, all.filter((row) => wanted[purpose].includes(row.status)), (row) => row.title);
      candidates = found.status === "found" ? [found.item] : found.status === "ambiguous" ? found.options : [];
      if (!candidates.length) {
        const any = resolveEntity(milestoneQuery, all, (row) => row.title);
        if (any.status === "found") {
          const status = MILESTONE_LABELS[any.item.status] || any.item.status;
          throw new NeedsChoice(`${bold(any.item.title)} is ${status.toLowerCase()}, so it can't be ${purpose === "fund" ? "funded" : purpose === "release" ? "approved or paid" : "sent back for revision"} right now.`);
        }
      }
    }
    if (candidates.length === 1) return { milestone: candidates[0], contract: contracts.find((row) => row.id === candidates[0].contract_id)! };
    if (!candidates.length) {
      const what = purpose === "fund" ? "waiting to be funded" : purpose === "release" ? "with submitted or approved work" : purpose === "revise" ? "with submitted work to revise" : "matching that";
      // "Pay the next milestone" can mean funding it; offer that when nothing is waiting for release.
      throw new NeedsChoice(`There's no milestone ${what}${contracts.length === 1 ? ` on ${bold(contracts[0].title)}` : ""} right now.`,
        purpose === "release" ? [choicesCard("Did you mean:", [{ label: "Fund the next milestone", message: "Fund the next milestone" }])] : []);
    }
    const people = await this.people(contracts.map((row) => row.freelancer_user_id));
    const owners = new Set(candidates.map((row) => contracts.find((item) => item.id === row.contract_id)?.freelancer_user_id));
    throw new NeedsChoice(`A few milestones are ${purpose === "fund" ? "waiting to be funded" : purpose === "release" ? "ready for release" : "waiting"} — which one?`, [choicesCard("Which milestone?", candidates.slice(0, 6).map((row) => {
      const contract = contracts.find((item) => item.id === row.contract_id);
      const who = contract ? nameOf(people.get(contract.freelancer_user_id)) : "";
      return { label: `${row.title} (${moneyMinor(row.amount_minor)})${who && owners.size > 1 ? ` · ${firstOf(who)}` : ""}`, message: this.retry({ milestone: row.title, contract: contract?.title || "this" }) };
    }))]);
  }

  /** The client's contracts with one freelancer, by name ("how much have I paid Felix"). */
  async freelancerContracts(nameQuery: unknown) {
    const contracts = await this.contracts();
    const people = await this.people(contracts.map((row) => row.freelancer_user_id));
    const partners = [...new Map(contracts.map((row) => [row.freelancer_user_id, { id: row.freelancer_user_id as string, name: nameOf(people.get(row.freelancer_user_id)) }])).values()].filter((row) => row.name);
    const found = resolveEntity(nameQuery, partners, (row) => row.name);
    if (found.status === "found") {
      this.remember({ freelancer: { name: found.item.name, freelancerId: found.item.id } });
      return { name: found.item.name, ids: contracts.filter((row) => row.freelancer_user_id === found.item.id).map((row) => row.id as string) };
    }
    if (found.status === "ambiguous") throw new NeedsChoice("Which freelancer do you mean?", [choicesCard("Which one?", found.options.slice(0, 6).map((row) => ({ label: row.name, message: this.retry({ freelancer: row.name }) })))]);
    throw new NeedsChoice(partners.length ? `You don't have a contract with “${String(nameQuery).slice(0, 60)}”. You've worked with:` : "You haven't hired anyone yet, so there's nothing to show for one freelancer.", partners.length ? [choicesCard("Your freelancers:", partners.slice(0, 6).map((row) => ({ label: row.name, message: this.retry({ freelancer: row.name }) })))] : []);
  }

  /** An applicant on one of the client's tasks, by name. */
  async applicant(nameQuery: unknown, taskQuery: unknown) {
    const proposals = await this.proposals();
    const tasks = await this.tasks();
    let pool = proposals;
    if (taskQuery && !(isDeictic(taskQuery) && !contextRefs(this.context).taskId && !contextRefs(this.context).taskSlug && !this.memory.task)) {
      try {
        const task = await this.task(taskQuery);
        pool = proposals.filter((row) => row.job_id === task.id);
      } catch (error) {
        // Two tasks share the name: the one this person applied to is the one meant.
        if (!(error instanceof NeedsChoice)) throw error;
        const ids = new Set(tasks.filter((task) => matchScore(String(taskQuery), task.title) >= 0.34).map((task) => task.id));
        const people = await this.people(proposals.filter((row) => ids.has(row.job_id)).map((row) => row.freelancer_user_id));
        const named = proposals.filter((row) => ids.has(row.job_id) && resolveEntity(nameQuery, [{ id: row.id, name: nameOf(people.get(row.freelancer_user_id)) }], (item) => item.name).status === "found");
        if (!named.length) throw error;
        pool = named;
      }
    }
    const people = await this.people(pool.map((row) => row.freelancer_user_id));
    const found = resolveEntity(nameQuery, pool.map((row): Row => ({ ...row, name: nameOf(people.get(row.freelancer_user_id)) })), (row) => row.name);
    if (found.status === "found") {
      const task = tasks.find((item) => item.id === found.item.job_id)!;
      const name = found.item.name || "the freelancer";
      this.remember({ freelancer: { name, freelancerId: found.item.freelancer_user_id, proposalId: found.item.id, taskTitle: task?.title } });
      return { proposal: found.item, task, name };
    }
    if (found.status === "ambiguous") {
      throw new NeedsChoice("Which applicant do you mean?", [choicesCard("Which applicant?", found.options.map((row) => {
        const task = tasks.find((item) => item.id === row.job_id);
        return { label: `${row.name || "Applicant"} · ${task?.title || ""}${task && sameTitle(tasks, task) ? ` · posted ${postedOn(task)}` : ""}`, message: this.retry({ freelancer: row.name, task: task?.title || "" }) };
      }))]);
    }
    throw new NeedsChoice(`I couldn't find an applicant called “${String(nameQuery || "").slice(0, 60)}” on your tasks.`);
  }
}

// ---------------------------------------------------------------------------
// Read tools. Each summary is the short, human answer; the cards carry the
// detail, so the summary never recites every row.
// ---------------------------------------------------------------------------
async function accountOverview(account: Account): Promise<ToolOutput> {
  const [tasks, proposals, contracts, milestones, conversations] = await Promise.all([account.tasks(), account.proposals(), account.contracts(), account.milestones(), account.conversations()]);
  const contractIds = contracts.map((row) => row.id);
  const contractById = new Map(contracts.map((row) => [row.id, row]));
  const taskById = new Map(tasks.map((row) => [row.id, row]));
  const people = await account.people(contracts.map((row) => row.freelancer_user_id));
  const who = (contractId: string) => nameOf(people.get(contractById.get(contractId)?.freelancer_user_id));
  const items: (Row & AttentionItem)[] = [];

  const fresh = new Map<string, number>();
  proposals.filter((row) => row.status === "submitted").forEach((row) => fresh.set(row.job_id, (fresh.get(row.job_id) || 0) + 1));
  for (const [taskId, count] of fresh) {
    const task = taskById.get(taskId);
    if (task) items.push({ kind: "proposals", label: `${count} new proposal${count === 1 ? "" : "s"} on ${task.title}`, detail: "Not opened yet", href: proposalsHref(task.slug), title: task.title, count });
  }
  const submitted = milestones.filter((row) => row.status === "submitted");
  const releases = submitted.length ? (await account.db.from("milestone_auto_releases").select("milestone_id, status, release_due_at").in("milestone_id", submitted.map((row) => row.id))).data || [] : [];
  for (const row of submitted) {
    const auto = releases.find((item: Row) => item.milestone_id === row.id && item.status === "scheduled" && item.release_due_at);
    items.push({ kind: "review", label: `Review submitted work: ${row.title}`, detail: `${moneyMinor(row.amount_minor)} on ${contractById.get(row.contract_id)?.title || "a contract"}${auto ? ` · pays automatically on ${shortDate(auto.release_due_at)}` : ""}`, href: contractHref(row.contract_id), title: row.title, amount: usd(row.amount_minor), person: who(row.contract_id), due: auto ? shortDate(auto.release_due_at) : null });
  }
  for (const row of milestones.filter((item) => item.status === "awaiting_funding")) {
    items.push({ kind: "fund", label: `Fund ${row.title}`, detail: `${moneyMinor(row.amount_minor)} on ${contractById.get(row.contract_id)?.title || "a contract"}`, href: contractHref(row.contract_id), title: row.title, amount: usd(row.amount_minor), person: who(row.contract_id) });
  }
  for (const row of milestones.filter((item) => item.status === "approved")) {
    items.push({ kind: "release", label: `Release payment for ${row.title}`, detail: `${moneyMinor(row.amount_minor)} approved, not yet paid`, href: contractHref(row.contract_id), title: row.title, amount: usd(row.amount_minor), person: who(row.contract_id) });
  }
  for (const row of conversations.filter((item) => Number(item.unread_count) > 0).slice(0, 5)) {
    items.push({ kind: "messages", label: `${row.unread_count} unread from ${row.other_display_name || "a conversation"}`, detail: String(row.last_message_body || "").slice(0, 120), href: conversationHref(row.conversation_id), person: row.other_display_name || "", count: Number(row.unread_count) });
  }
  if (contractIds.length) {
    const [changes, disputes] = await Promise.all([
      account.db.from("contract_change_requests").select("id, contract_id, title, amount_minor, proposed_by_user_id").in("contract_id", contractIds).eq("status", "proposed"),
      account.db.from("disputes").select("id, contract_id, status, reason").in("contract_id", contractIds).in("status", ["opened", "awaiting_client", "awaiting_freelancer", "under_review"]),
    ]);
    for (const row of (changes.data || []).filter((item: Row) => item.proposed_by_user_id !== account.userId)) {
      items.push({ kind: "change_request", label: `Change request: ${row.title}`, detail: `${row.amount_minor ? moneyMinor(row.amount_minor) + " · " : ""}${contractById.get(row.contract_id)?.title || ""}`, href: contractHref(row.contract_id), title: row.title, amount: row.amount_minor ? usd(row.amount_minor) : null });
    }
    for (const row of disputes.data || []) {
      items.push({ kind: "dispute", label: `Dispute ${row.status === "awaiting_client" ? "waiting for your reply" : "open"}`, detail: contractById.get(row.contract_id)?.title || "", href: disputeHref(row.id), contract: contractById.get(row.contract_id)?.title || "" });
    }
  }
  const drafts = tasks.filter((row) => row.status === "draft");
  if (drafts.length) items.push({ kind: "drafts", label: `${drafts.length} draft task${drafts.length === 1 ? "" : "s"} not posted yet`, detail: drafts.slice(0, 2).map((row) => row.title).join(", "), href: "/app/jobs?status=draft", count: drafts.length });

  const shown = items.slice(0, 12);
  // "Fund it" after this means the one milestone waiting, when there is only one.
  const toFund = items.filter((row) => row.kind === "fund");
  if (toFund.length === 1) {
    const row = milestones.find((item) => item.status === "awaiting_funding")!;
    account.remember({ milestone: { id: row.id, title: row.title, contractId: row.contract_id, contract: contractById.get(row.contract_id)?.title, status: row.status, amount: usd(row.amount_minor) } });
  }
  return {
    summary: overviewReply(items),
    cards: shown.length ? [{ type: "attention", items: shown.map(({ kind, label, detail, href }) => ({ kind, label, detail, href })) }] : [],
    data: shown.map(({ kind, label, detail }) => ({ kind, label, detail })),
  };
}

async function listTasks(account: Account, input: Row): Promise<ToolOutput> {
  const status = String(input.status || "all");
  const counts = new Map<string, number>();
  (await account.proposals()).filter(LIVE_PROPOSAL).forEach((row) => counts.set(row.job_id, (counts.get(row.job_id) || 0) + 1));
  const tasks = (await account.tasks()).filter((row) => status === "draft" ? row.status === "draft" : status === "open" ? ["published", "paused"].includes(row.status) : status === "closed" ? ["closed", "filled", "cancelled"].includes(row.status) : true);
  if (input.sort === "proposals") tasks.sort((x, y) => (counts.get(y.id) || 0) - (counts.get(x.id) || 0));
  const items = tasks.slice(0, 20).map((row) => ({ id: row.id, title: row.title, status: row.status, statusLabel: TASK_LABELS[row.status] || row.status, proposals: counts.get(row.id) || 0, href: row.status === "draft" ? editHref(row.slug) : taskHref(row.slug), updatedAt: row.updated_at }));
  account.remember({ shown: "list", list: { kind: "tasks", items: items.slice(0, 10).map((row) => ({ id: row.id, label: row.title })) } });
  if (items.length === 1) account.remember({ task: { id: items[0].id, title: items[0].title, status: items[0].status } });
  const word = status === "all" ? "" : status === "draft" ? "draft " : `${status} `;
  if (!items.length) return { summary: status === "draft" ? "You don't have any drafts. Tell me what you need and I'll write one." : `You don't have any ${word}tasks right now.`, cards: [], data: [] };
  const busiest = [...items].sort((x, y) => y.proposals - x.proposals)[0];
  const insight = status === "draft" ? " Say “post it” to publish the newest one."
    : busiest.proposals ? ` ${bold(busiest.title)} has the most interest, with ${busiest.proposals} applicant${busiest.proposals === 1 ? "" : "s"}.`
      : " None has applicants yet — inviting a few freelancers usually gets things moving.";
  return { summary: `You have ${tasks.length} ${word}task${tasks.length === 1 ? "" : "s"}.${insight}`, cards: [{ type: "tasks", items }], data: items };
}

function budgetOf(task: Row) {
  const hourly = task.engagement_type === "hourly";
  const low = hourly ? task.hourly_min_minor : task.budget_min_minor, high = hourly ? task.hourly_max_minor : task.budget_max_minor;
  if (!low && !high) return "Not set";
  const range = low && high && low !== high ? `${moneyMinor(low)}–${moneyMinor(high)}` : moneyMinor(high || low);
  return hourly ? `${range}/hr` : `${range} fixed price`;
}

async function taskDetails(account: Account, input: Row): Promise<ToolOutput> {
  const task = await account.task(input.task);
  const proposals = (await account.proposals()).filter((row) => row.job_id === task.id);
  const live = proposals.filter(LIVE_PROPOSAL);
  const invitations = await account.db.from("job_invitations").select("id", { count: "exact", head: true }).eq("job_id", task.id);
  const card = {
    type: "task", id: task.id, title: task.title, status: task.status, statusLabel: TASK_LABELS[task.status] || task.status, href: taskHref(task.slug), proposalsHref: proposalsHref(task.slug), editHref: editHref(task.slug),
    budget: budgetOf(task), proposals: proposals.length, shortlisted: proposals.filter((row) => row.status === "shortlisted").length, invitations: invitations.count ?? 0, publishedAt: task.published_at,
  };
  account.remember({ task: { id: task.id, title: task.title, status: task.status } });
  const state = card.statusLabel.toLowerCase();
  const summary = task.status === "draft" ? `${bold(task.title)} is still a draft. Say “post it” when you're ready for applicants.`
    : !live.length ? `${bold(task.title)} is ${state}, but no one has applied yet${card.invitations ? "" : " — inviting a few freelancers usually helps"}.`
      : `${bold(task.title)} is ${state} with ${live.length} applicant${live.length === 1 ? "" : "s"}${card.shortlisted ? `, ${card.shortlisted} shortlisted` : ""}. Want me to rank them?`;
  return { summary, cards: [card, ...(live.length > 1 ? [choicesCard("", [{ label: "Rank the applicants", message: `Top applicants for ${task.title}` }])] : [])], data: card };
}

async function rankApplicantsTool(account: Account, input: Row): Promise<ToolOutput> {
  let task = await account.task(input.task, { purpose: "applicants" });
  const mode = MODE_LABELS[String(input.mode)] ? String(input.mode) : "best";
  let note = "";
  let proposals = (await account.proposals()).filter((row) => row.job_id === task.id && LIVE_PROPOSAL(row));
  // "My latest task" with nobody on it yet: show the newest open task that has applicants instead, and say so.
  if (!proposals.some(OPEN_PROPOSAL) && /\b(latest|newest|most recent|recent|last)\b/i.test(String(input.task ?? ""))) {
    const open = new Set((await account.proposals()).filter(OPEN_PROPOSAL).map((row) => row.job_id));
    const other = [...await account.tasks()].filter((row) => open.has(row.id) && ["published", "paused"].includes(row.status)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (other) {
      note = `Your newest task, ${bold(task.title)}, has no applicants yet, so here's ${bold(other.title)}. `;
      task = other;
      proposals = (await account.proposals()).filter((row) => row.job_id === task.id && LIVE_PROPOSAL(row));
    }
  }
  account.remember({ task: { id: task.id, title: task.title, status: task.status } });
  if (!proposals.length) {
    return { summary: `No one has applied to ${bold(task.title)} yet. Inviting a few freelancers is the quickest way to get proposals — they apply for free.`, cards: [{ type: "link", label: "Find talent to invite", href: "/find-talent" }], data: [] };
  }
  const ranked = await account.db.rpc("rank_job_proposals", { p_job_id: task.id });
  if (ranked.error) throw new NeedsChoice(plain(ranked.error, "I couldn't rank the applicants for this task."));
  const people = await account.people(proposals.map((row) => row.freelancer_user_id));
  const scores = new Map(((ranked.data || []) as Row[]).map((row) => [row.proposal_id, row]));
  const hourly = task.engagement_type === "hourly";
  // Delivery history (on-time and first-time acceptance) and verified
  // certifications come from the same verified track record the profile shows.
  const records = new Map<string, Row>();
  await Promise.all(proposals.slice(0, 15).map(async (row) => {
    const record = await account.db.rpc("freelancer_track_record", { p_user_id: row.freelancer_user_id });
    if (!record.error && record.data) records.set(row.freelancer_user_id, record.data as Row);
  }));
  const certs = await account.db.from("freelancer_certifications").select("freelancer_user_id").in("freelancer_user_id", proposals.map((row) => row.freelancer_user_id)).eq("verification_status", "verified");
  const rows: Applicant[] = proposals.map((row) => {
    const person = people.get(row.freelancer_user_id) || {};
    const score = scores.get(row.id) || {};
    const record = records.get(row.freelancer_user_id) || {};
    const skills = String((score.reasons || []).find((item: string) => /skills you asked for/.test(item)) || "").match(/(\d+) of (\d+)/);
    const amountMinor = hourly ? row.proposed_rate_minor : row.proposed_budget_minor;
    const share = (value: unknown) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Math.min(1, Number(value) / 100));
    return {
      proposalId: row.id, freelancerId: row.freelancer_user_id, name: nameOf(person) || "Applicant", headline: person.professional_title || null, slug: person.profile_slug || null, status: row.status,
      amount: amountMinor != null ? usd(amountMinor) : null, hourly, rate: person.hourly_rate_minor != null ? usd(person.hourly_rate_minor) : null,
      rating: Number(person.average_rating || 0), contracts: Number(person.completed_contracts_count || 0), years: Number(person.years_experience || 0), level: person.experience_level || null,
      // The track record reports whole percentages (0-100).
      onTime: share(record.on_time_rate), firstPass: share(record.first_pass_rate),
      certs: (certs.data || []).filter((item: Row) => item.freelancer_user_id === row.freelancer_user_id).length,
      skillsMatched: skills ? Number(skills[1]) : null, skillsWanted: skills ? Number(skills[2]) : null, score: Number(score.score || 0), reasons: score.reasons || [],
    };
  });
  const ordered = rankApplicants(rows, mode).slice(0, 8);
  const items = ordered.map((row) => ({
    proposalId: row.proposalId, freelancerId: row.freelancerId, name: row.name, headline: row.headline, amount: row.amount, amountLabel: row.amount != null ? `${money(row.amount)}${row.hourly ? "/hr" : ""}` : null,
    rate: row.rate, rating: row.rating, contracts: row.contracts, onTime: row.onTime, score: Math.round(row.score), status: row.status, reason: row.reason, href: proposalHref(row.proposalId), profileHref: profileHref(row.slug),
  }));
  account.remember({
    shown: "applicants",
    applicants: { taskId: task.id, taskTitle: task.title, mode, items: items.map((row) => ({ name: row.name, freelancerId: row.freelancerId, proposalId: row.proposalId, amount: row.amount, taskTitle: task.title })) },
    // A ranking names several people: "her" now needs a pick, unless only one applied.
    freelancer: items.length === 1 ? { name: items[0].name, freelancerId: items[0].freelancerId, proposalId: items[0].proposalId, amount: items[0].amount, taskTitle: task.title } : undefined,
  });
  return {
    summary: `${note}${rankReply(task.title, mode, items, { mentioned: Boolean(note) })}`,
    cards: items.length ? [{ type: "applicants", task: { id: task.id, title: task.title, href: proposalsHref(task.slug) }, mode, modeLabel: MODE_LABELS[mode], items }] : [],
    data: items.map(({ name, amountLabel, rating, contracts, onTime, score, status, reason }) => ({ name, bid: amountLabel, rating, contracts, onTime, score, status, reason })),
  };
}

async function listInvitations(account: Account, input: Row): Promise<ToolOutput> {
  let query = account.db.from("job_invitations").select("id, job_id, freelancer_user_id, status, created_at").eq("client_user_id", account.userId).order("created_at", { ascending: false }).limit(30);
  let task: Row | null = null;
  if (input.task && !isDeictic(input.task)) { task = await account.task(input.task); query = query.eq("job_id", task.id); }
  const result = await query;
  if (result.error) throw result.error;
  const rows = (result.data || []) as Row[];
  const tasks = await account.tasks();
  const people = await account.people(rows.map((row) => row.freelancer_user_id));
  const items = rows.map((row) => ({ id: row.id, task: tasks.find((item) => item.id === row.job_id)?.title || "A task", freelancer: nameOf(people.get(row.freelancer_user_id)) || "Freelancer", status: row.status, sentAt: row.created_at, href: "/app/invitations" }));
  if (!items.length) return { summary: `You haven't sent any invitations${task ? ` for ${bold(task.title)}` : ""} yet. Invited freelancers apply for free, so it's a good way to get strong proposals.`, cards: [], data: [] };
  const accepted = items.filter((row) => row.status === "accepted").length;
  const waiting = items.filter((row) => ["pending", "viewed"].includes(row.status)).length;
  return { summary: `You've sent ${items.length} invitation${items.length === 1 ? "" : "s"}${task ? ` for ${bold(task.title)}` : ""}${accepted ? ` — ${accepted} accepted` : ""}${waiting ? `${accepted ? "," : " —"} ${waiting} still waiting for a reply` : ""}.`, cards: [{ type: "invitations", items }], data: items };
}

async function listContracts(account: Account, input: Row): Promise<ToolOutput> {
  const status = String(input.status || "all");
  const contracts = (await account.contracts()).filter((row) => status === "all" || (status === "active" ? ["active", "pending_funding", "paused", "disputed"].includes(row.status) : row.status === status));
  const people = await account.people(contracts.map((row) => row.freelancer_user_id));
  const items = contracts.slice(0, 20).map((row) => ({ id: row.id, title: row.title, freelancer: nameOf(people.get(row.freelancer_user_id)) || "Freelancer", status: row.status, value: row.contract_type === "hourly" ? null : usd(row.total_value_minor), hourlyRate: row.hourly_rate_minor ? usd(row.hourly_rate_minor) : null, href: contractHref(row.id) }));
  account.remember({ shown: "list", list: { kind: "contracts", items: items.slice(0, 10).map((row) => ({ id: row.id, label: row.title })) } });
  if (!items.length) return { summary: status === "all" ? "You don't have any contracts yet — they start when a freelancer accepts your offer." : `You don't have any ${status} contracts.`, cards: [], data: [] };
  const active = contracts.filter((row) => ["active", "pending_funding", "paused", "disputed"].includes(row.status)).length;
  const biggest = [...items].filter((row) => row.value).sort((x, y) => Number(y.value) - Number(x.value))[0];
  const lead = status === "all" ? `You have ${contracts.length} contract${contracts.length === 1 ? "" : "s"}${active ? `, ${active} active` : ""}.` : `You have ${contracts.length} ${status} contract${contracts.length === 1 ? "" : "s"}.`;
  return { summary: `${lead}${biggest && items.length > 1 ? ` The largest is ${bold(biggest.title)} with ${biggest.freelancer} (${money(Number(biggest.value))}).` : ""}`, cards: [{ type: "contracts", items }], data: items };
}

async function contractDetails(account: Account, input: Row): Promise<ToolOutput> {
  const contract = await account.contract(input.contract);
  const milestones = (await account.milestones()).filter((row) => row.contract_id === contract.id);
  const people = await account.people([contract.freelancer_user_id]);
  const todos = (await account.db.from("contract_tasks").select("id, title, status, milestone_id, sequence").eq("contract_id", contract.id).order("sequence")).data || [];
  let hoursThisWeek: number | null = null;
  if (contract.contract_type === "hourly") {
    const monday = periodFor("this_week").from!.slice(0, 10);
    const entries = (await account.db.from("work_diary_entries").select("minutes").eq("contract_id", contract.id).gte("work_date", monday)).data || [];
    hoursThisWeek = Math.round(entries.reduce((sum: number, row: Row) => sum + Number(row.minutes || 0), 0) / 6) / 10;
  }
  const sum = (statuses: string[]) => usd(milestones.filter((row) => statuses.includes(row.status)).reduce((total, row) => total + Number(row.amount_minor || 0), 0));
  const freelancer = nameOf(people.get(contract.freelancer_user_id)) || "your freelancer";
  const card = {
    type: "contract", id: contract.id, title: contract.title, status: contract.status, freelancer, contractType: contract.contract_type, value: usd(contract.total_value_minor),
    hourlyRate: contract.hourly_rate_minor ? usd(contract.hourly_rate_minor) : null, hoursThisWeek, funded: sum(["funded", "in_progress", "submitted", "revision_requested", "approved"]), released: sum(["released"]), href: contractHref(contract.id),
  };
  const milestoneCard = { type: "milestones", contractId: contract.id, items: milestones.map((row) => ({ id: row.id, title: row.title, status: row.status, statusLabel: MILESTONE_LABELS[row.status] || row.status, amount: usd(row.amount_minor), due: row.due_at, href: contractHref(contract.id) })) };
  const titleOf = new Map(milestones.map((row) => [row.id, row.title]));
  const todoCard = { type: "todos", contractId: contract.id, items: (todos as Row[]).slice(0, 30).map((row) => ({ id: row.id, title: row.title, status: row.status, milestone: titleOf.get(row.milestone_id) || null })) };
  const current = milestones.find((row) => !["released", "refunded", "cancelled", "draft"].includes(row.status)) || milestones.find((row) => row.status === "draft");
  account.remember({
    contract: { id: contract.id, title: contract.title, freelancer: nameOf(people.get(contract.freelancer_user_id)) || undefined },
    milestone: current ? { id: current.id, title: current.title, contractId: contract.id, contract: contract.title, status: current.status, amount: usd(current.amount_minor) } : undefined,
    shown: "list", list: { kind: "milestones", items: milestones.slice(0, 10).map((row) => ({ id: row.id, label: row.title, contractId: contract.id, contract: contract.title })) },
  });
  const NEXT_STEP: Record<string, string> = {
    awaiting_funding: "waiting for you to fund it", draft: "still a draft — fund it when you're ready", funded: "funded, so work can start", in_progress: `in progress with ${firstOf(freelancer)}`,
    submitted: "submitted and waiting for your review", revision_requested: `back with ${firstOf(freelancer)} for a revision`, approved: "approved and ready to release", disputed: "in dispute",
  };
  const state = String(contract.status).replace(/_/g, " ");
  let summary = `${bold(contract.title)} with ${freelancer} is ${state}.`;
  if (card.released > 0) summary += ` ${money(card.released)} has been paid so far.`;
  if (current) summary += ` Next up is ${bold(current.title)} (${moneyMinor(current.amount_minor)}), ${NEXT_STEP[current.status] || (MILESTONE_LABELS[current.status] || current.status).toLowerCase()}.`;
  else if (milestones.length) summary += " Every milestone is settled.";
  if (hoursThisWeek != null) summary += ` ${hoursThisWeek} hours logged this week.`;
  const cards: Card[] = [card];
  if (milestones.length) cards.push(milestoneCard);
  if (todos.length) cards.push(todoCard);
  return { summary, cards, data: { contract: card, milestones: milestoneCard.items, todos: todoCard.items } };
}

const UNKNOWN_PERIOD: ToolOutput = { summary: "I couldn't tell which dates you mean. Try “the last 15 days”, “last month”, “1-15 Nov” or “in October”.", cards: [], data: { error: "unknown period" } };
// An unreadable period is said back, never quietly answered as "all time".
const badPeriod = (value: unknown) => value != null && value !== "" && !isPeriodKey(value);

async function spendingSummary(account: Account, input: Row): Promise<ToolOutput> {
  if (badPeriod(input.period)) return UNKNOWN_PERIOD;
  const period = periodFor(String(input.period || "all_time"));
  const other = isPeriodKey(input.compare) && input.compare !== period.key ? periodFor(String(input.compare)) : null;
  const measure = MEASURES.includes(String(input.measure)) ? String(input.measure) : "net";
  let contractIds: string[] | null = null;
  let task: Row | null = null;
  let who = "";
  if (input.task) {
    task = await account.task(input.task);
    contractIds = (await account.contracts()).filter((row) => row.job_id === task!.id).map((row) => row.id);
  } else if (input.freelancer) {
    const scope = await account.freelancerContracts(input.freelancer);
    who = scope.name;
    contractIds = scope.ids;
  }
  const transactions = await account.transactions() as Transaction[];
  const totals = spendingTotals(transactions, period, contractIds);
  const contracts = await account.contracts();
  const people = await account.people(contracts.map((row) => row.freelancer_user_id));
  const byContract = spendingByContract(transactions, period, contracts.map((row) => ({ id: row.id, title: row.title, freelancer: nameOf(people.get(row.freelancer_user_id)) || undefined })));
  if (task) account.remember({ task: { id: task.id, title: task.title, status: task.status } });
  const otherTotals = other ? spendingTotals(transactions, other, contractIds) : null;
  const key = measure === "net" ? "net" : measure as keyof typeof totals;
  const summary = spendingReply(totals, period, byContract, task?.title || "", { who, measure }) + (other && otherTotals ? ` ${compareSpendLine(totals[key], otherTotals[key], other)}` : "");
  return {
    summary,
    cards: [
      { type: "spending", period, dates: dateRange(period), currency: "USD", totals, measure, ...(other && otherTotals ? { compare: { period: other, net: otherTotals[key] } } : {}), task: task ? { id: task.id, title: task.title, href: taskHref(task.slug) } : null, freelancer: who || null },
      periodChips("spending_summary", input),
    ],
    data: { period, totals, byContract: byContract.slice(0, 5), ...(other && otherTotals ? { compare: { period: other, totals: otherTotals } } : {}) },
  };
}

/** "1 Nov – 15 Nov 2026" for a card; empty for all time. */
function dateRange(period: { from: string | null; to: string | null; key: string }) {
  if (!period.from) return "";
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const end = period.to ? new Date(Math.min(new Date(period.to).getTime() - 1, Date.now())).toISOString() : new Date().toISOString();
  const year = new Date(end).getUTCFullYear();
  const start = day(period.from), finish = day(end);
  return start === finish ? `${start} ${year}` : `${start} – ${finish} ${year}`;
}

async function listTransactions(account: Account, input: Row): Promise<ToolOutput> {
  if (badPeriod(input.period)) return UNKNOWN_PERIOD;
  const limit = Math.min(Math.max(Number(input.limit) || 10, 1), 25);
  const period = input.period ? periodFor(String(input.period)) : null;
  const kind = ["funding", "release", "refund"].includes(String(input.kind)) ? String(input.kind) : "";
  const scope = input.freelancer ? await account.freelancerContracts(input.freelancer) : null;
  const contracts = new Map((await account.contracts()).map((row) => [row.id, row.title]));
  const matching = (await account.transactions()).filter((row) => {
    if (kind && row.transaction_type !== kind) return false;
    if (scope && !scope.ids.includes(row.contract_id)) return false;
    const at = row.processed_at || row.created_at;
    return !period || (!(period.from && at < period.from) && !(period.to && at >= period.to));
  });
  const items = matching.slice(0, limit).map((row) => ({ id: row.id, kind: row.transaction_type, status: row.status, amount: usd(row.amount_minor), fee: usd(row.stripe_fee_minor || 0), date: row.processed_at || row.created_at, contract: contracts.get(row.contract_id) || null, href: row.contract_id ? contractHref(row.contract_id) : "/app/reports/transactions" }));
  const noun: Record<string, [string, string]> = { funding: ["funding", "fundings"], release: ["release", "releases"], refund: ["refund", "refunds"] };
  const [one, many] = noun[kind] || ["payment", "payments"];
  const when = period ? ` ${periodWhen(period)}` : "";
  const withWho = scope ? ` with ${bold(scope.name)}` : "";
  const chips = period ? [periodChips("list_transactions", input)] : [];
  if (!items.length) return { summary: `No ${many}${withWho}${when}.`, cards: chips, data: [] };
  if (!period && !kind && !scope) {
    const latest = items[0];
    const verb: Record<string, string> = { funding: "funding", release: "a release", refund: "a refund", fee: "a fee" };
    return { summary: `Your latest payment was ${verb[latest.kind] || latest.kind} of ${bold(money(latest.amount))}${latest.contract ? ` on ${bold(latest.contract)}` : ""}, ${shortDate(latest.date)}.`, cards: [{ type: "transactions", items }, { type: "link", label: "All transactions", href: "/app/reports/transactions" }], data: items };
  }
  const succeeded = matching.filter((row) => row.status === "succeeded");
  const total = usd(succeeded.reduce((sum, row) => sum + (Number(row.amount_minor) || 0), 0));
  const more = matching.length > items.length ? ` Showing the latest ${items.length}.` : "";
  return {
    summary: `${matching.length === 1 ? `One ${one}` : `${matching.length} ${many}`}${withWho}${when}${kind && total > 0 ? `, ${bold(money(total))} in total` : ""}.${more}`,
    cards: [{ type: "transactions", title: `${many[0].toUpperCase()}${many.slice(1)}${period ? ` ${periodWhen(period)}` : ""}`, items }, ...chips],
    data: items,
  };
}

async function spendingBreakdown(account: Account, input: Row): Promise<ToolOutput> {
  if (badPeriod(input.period)) return UNKNOWN_PERIOD;
  const by = ["month", "week", "freelancer", "task"].includes(String(input.by)) ? String(input.by) : "month";
  const period = periodFor(String(input.period || (by === "month" ? "this_year" : by === "week" ? "last_3_months" : "all_time")));
  const contracts = await account.contracts();
  const tasks = new Map((await account.tasks()).map((row) => [row.id, row]));
  const people = await account.people(contracts.map((row) => row.freelancer_user_id));
  const rows = breakdownRows(await account.transactions() as Transaction[], period, by, contracts.map((row) => {
    const task = tasks.get(row.job_id);
    return { id: row.id, title: row.title, freelancer: nameOf(people.get(row.freelancer_user_id)) || undefined, task: task?.title, taskHref: task ? taskHref(task.slug) : undefined, href: contractHref(row.id) };
  }));
  const total = Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
  const label: Record<string, string> = { month: "Spending by month", week: "Spending by week", freelancer: "Spending by freelancer", task: "Spending by task" };
  return {
    summary: breakdownReply(rows, by, period),
    cards: [{ type: "breakdown", title: label[by], by, period, dates: dateRange(period), total, rows: rows.slice(0, by === "month" ? 24 : by === "week" ? 26 : 10) }, periodChips("spending_breakdown", { ...input, by, period: period.key })],
    data: { by, period, total, rows: rows.slice(0, 12) },
  };
}

async function activitySummary(account: Account, input: Row): Promise<ToolOutput> {
  if (badPeriod(input.period)) return UNKNOWN_PERIOD;
  const period = periodFor(String(input.period || "this_week"));
  const other = isPeriodKey(input.compare) && input.compare !== period.key ? periodFor(String(input.compare)) : null;
  const data = { tasks: await account.tasks(), proposals: await account.proposals(), contracts: await account.contracts(), milestones: await account.milestones() };
  const counts = activityCounts(data, period);
  const compare = other ? { period: other, counts: activityCounts(data, other) } : null;
  const net = spendingTotals(await account.transactions() as Transaction[], period).net;
  const focus = typeof input.focus === "string" ? input.focus : "all";
  const items = [
    { key: "proposals", label: "Proposals received", value: counts.proposals, href: "/app/jobs" },
    { key: "hires", label: "Hires", value: counts.hires, href: "/app/contracts" },
    { key: "tasks", label: "Tasks posted", value: counts.tasks, href: "/app/jobs" },
    { key: "funded", label: "Milestones funded", value: counts.funded, href: "/app/contracts" },
    { key: "released", label: "Payments released", value: counts.released, href: "/app/reports/transactions" },
  ].map((row) => ({ ...row, before: compare ? compare.counts[row.key as keyof typeof counts] : undefined }));
  return {
    summary: activityReply(counts, period, { focus, compare, net }),
    cards: [{ type: "stats", title: `Activity ${periodWhen(period)}`, period, dates: dateRange(period), compareLabel: other?.label || null, items, net }, periodChips("activity_summary", input)],
    data: { period, counts, net, ...(compare ? { compare } : {}) },
  };
}

async function upcomingDue(account: Account, input: Row): Promise<ToolOutput> {
  if (badPeriod(input.period)) return UNKNOWN_PERIOD;
  const period = aheadPeriod(String(input.period || "next_14_days"));
  const contracts = new Map((await account.contracts()).map((row) => [row.id, row]));
  const open = (await account.milestones()).filter((row) => row.due_at && !["released", "approved", "cancelled", "refunded", "paid"].includes(row.status) && ["active", "pending_funding", "paused"].includes(String(contracts.get(row.contract_id)?.status)));
  const now = new Date().toISOString();
  const overdue = open.filter((row) => row.due_at < now).length;
  const due = open.filter((row) => !(period.from && row.due_at < period.from) && !(period.to && row.due_at >= period.to)).sort((x, y) => String(x.due_at).localeCompare(String(y.due_at)));
  const shape = (row: Row) => ({ id: row.id, title: row.title, status: row.status, due: row.due_at, amount: usd(row.amount_minor), contract: contracts.get(row.contract_id)?.title, href: contractHref(row.contract_id) });
  const items = due.slice(0, 12).map(shape);
  // "what's overdue?": the late ones too, oldest first.
  const late = input.overdue === true ? open.filter((row) => row.due_at < now).sort((x, y) => String(x.due_at).localeCompare(String(y.due_at))).slice(0, 12).map(shape) : [];
  if (items.length === 1) {
    const row = due[0];
    account.remember({ milestone: { id: row.id, title: row.title, contractId: row.contract_id, contract: contracts.get(row.contract_id)?.title, status: row.status, amount: usd(row.amount_minor) } });
  }
  // In the order the cards show them (overdue first), so "fund the second one" picks the right row.
  const listed = [...(late.length ? open.filter((row) => row.due_at < now).sort((x, y) => String(x.due_at).localeCompare(String(y.due_at))).slice(0, 12) : []), ...due.slice(0, 12)];
  if (listed.length) account.remember({ shown: "list", list: { kind: "milestones", items: listed.slice(0, 10).map((row) => ({ id: row.id, label: row.title, contractId: row.contract_id, contract: contracts.get(row.contract_id)?.title })) } });
  return {
    summary: (input.overdue === true && !late.length ? "Nothing is overdue. " : "") + upcomingReply(items.map((row) => ({ ...row, contract: row.contract || undefined })), period, overdue, late),
    cards: [...(late.length ? [{ type: "milestones", title: "Overdue", items: late }] : []), ...(items.length ? [{ type: "milestones", title: `Due ${periodWhen(period)}`, items }] : []), periodChips("upcoming_due", input)],
    data: { period, items, overdue },
  };
}

async function unreadMessages(account: Account): Promise<ToolOutput> {
  const rows = (await account.conversations()).filter((row) => Number(row.unread_count) > 0);
  const items = rows.slice(0, 10).map((row) => ({ conversationId: row.conversation_id, name: row.other_display_name || row.subject || "Conversation", preview: String(row.last_message_body || "").slice(0, 160), unread: Number(row.unread_count), at: row.last_message_created_at, href: conversationHref(row.conversation_id) }));
  const total = items.reduce((sum, row) => sum + row.unread, 0);
  if (!total) return { summary: "You're all caught up — no unread messages.", cards: [], data: [] };
  if (items.length === 1) account.remember({ freelancer: { name: items[0].name } });
  const top = [...items].sort((x, y) => y.unread - x.unread)[0];
  return { summary: items.length === 1 ? `You have ${total} unread message${total === 1 ? "" : "s"} from ${bold(top.name)}.` : `You have ${total} unread messages, most from ${bold(top.name)}.`, cards: [{ type: "messages", items }], data: items };
}

async function conversationWith(account: Account, person: unknown) {
  const conversations = await account.conversations();
  const found = resolveEntity(person, conversations.map((row): Row => ({ ...row, id: row.conversation_id })), (row) => `${row.other_display_name || ""}`);
  if (found.status === "found") return found.item;
  // Several conversations with the same person: the most recent one (the list is newest first).
  if (found.status === "ambiguous" && new Set(found.options.map((row) => row.other_user_id)).size === 1) return found.options[0];
  if (found.status === "ambiguous") {
    throw new NeedsChoice("Which conversation do you mean?", [choicesCard("Which conversation?", found.options.map((row) => ({ label: `${row.other_display_name || "Conversation"} · ${row.subject || ""}`, message: account.retry({ person: row.other_display_name }) })))]);
  }
  throw new NeedsChoice(`I couldn't find a conversation with “${String(person || "").slice(0, 60)}”. You can only message people you already have a conversation with.`);
}

async function messagesWith(account: Account, input: Row): Promise<ToolOutput> {
  const conversation = await conversationWith(account, input.person);
  const result = await account.db.rpc("list_conversation_messages", { p_conversation_id: conversation.conversation_id, p_before: null, p_limit: 10 });
  if (result.error) throw new NeedsChoice(plain(result.error, "I couldn't open that conversation."));
  const items = ((result.data || []) as Row[]).slice(0, 10).reverse().map((row) => ({ from: row.sender_user_id === account.userId ? "You" : row.sender_display_name || conversation.other_display_name, body: String(row.body || "").slice(0, 500), at: row.created_at }));
  account.remember({ freelancer: { name: conversation.other_display_name, freelancerId: conversation.other_user_id || undefined } });
  const theirs = [...items].reverse().find((row) => row.from !== "You");
  const last = items[items.length - 1];
  const summary = !items.length ? `You and ${bold(conversation.other_display_name)} haven't exchanged messages yet.`
    : last.from === "You" ? `You wrote last, on ${shortDate(last.at)} — ${firstOf(conversation.other_display_name)} hasn't replied yet.`
      : `${bold(conversation.other_display_name)} wrote last, on ${shortDate(theirs?.at)}${Number(conversation.unread_count) ? " — you haven't read it yet" : ""}.`;
  return { summary, cards: [{ type: "thread", conversationId: conversation.conversation_id, name: conversation.other_display_name, href: conversationHref(conversation.conversation_id), items }], data: items };
}

async function listReviews(account: Account): Promise<ToolOutput> {
  const result = await account.db.from("reviews").select("id, contract_id, reviewer_user_id, reviewee_user_id, rating, title, body, direction, status, created_at")
    .or(`reviewer_user_id.eq.${account.userId},reviewee_user_id.eq.${account.userId}`).order("created_at", { ascending: false }).limit(20);
  if (result.error) throw result.error;
  const contracts = new Map((await account.contracts()).map((row) => [row.id, row.title]));
  const items = ((result.data || []) as Row[]).map((row) => ({ id: row.id, contract: contracts.get(row.contract_id) || null, rating: row.rating, title: row.title, body: String(row.body || "").slice(0, 300), direction: row.reviewer_user_id === account.userId ? "given" : "received", status: row.status, at: row.created_at }));
  const received = items.filter((row) => row.direction === "received");
  const average = received.length ? Math.round(received.reduce((sum, row) => sum + Number(row.rating || 0), 0) / received.length * 10) / 10 : null;
  if (!items.length) return { summary: "No reviews yet — you can leave one when a contract is completed.", cards: [], data: [] };
  return { summary: received.length ? `Freelancers have rated you ${bold(`${average}★`)} on average across ${received.length} review${received.length === 1 ? "" : "s"}${items.length - received.length ? `, and you've written ${items.length - received.length}` : ""}.` : `You've written ${items.length} review${items.length === 1 ? "" : "s"}; none received yet.`, cards: [{ type: "reviews", items }], data: items };
}

async function disputesAndChanges(account: Account): Promise<ToolOutput> {
  const contracts = await account.contracts();
  const ids = contracts.map((row) => row.id);
  const titles = new Map(contracts.map((row) => [row.id, row.title]));
  if (!ids.length) return { summary: "No disputes or change requests — all quiet.", cards: [], data: [] };
  const [disputes, changes] = await Promise.all([
    account.db.from("disputes").select("id, contract_id, status, category, created_at").in("contract_id", ids).order("created_at", { ascending: false }).limit(20),
    account.db.from("contract_change_requests").select("id, contract_id, title, status, amount_minor, created_at").in("contract_id", ids).order("created_at", { ascending: false }).limit(20),
  ]);
  const items = [
    ...((disputes.data || []) as Row[]).map((row) => ({ id: row.id, kind: "dispute", title: `Dispute${row.category ? ` (${String(row.category).replace(/_/g, " ")})` : ""}`, status: row.status, contract: titles.get(row.contract_id) || null, amount: null, href: disputeHref(row.id) })),
    ...((changes.data || []) as Row[]).map((row) => ({ id: row.id, kind: "change_request", title: row.title, status: row.status, contract: titles.get(row.contract_id) || null, amount: row.amount_minor != null ? usd(row.amount_minor) : null, href: contractHref(row.contract_id) })),
  ];
  const open = items.filter((row) => ["opened", "awaiting_client", "awaiting_freelancer", "under_review", "proposed"].includes(row.status));
  const waiting = open.find((row) => row.status === "awaiting_client" || row.status === "proposed");
  const summary = !items.length ? "No disputes or change requests — all quiet."
    : !open.length ? "Nothing is open right now; everything below is settled."
      : `${open.length} ${open.length === 1 ? "is" : "are"} open${waiting ? `, and ${bold(waiting.title)}${waiting.contract ? ` on ${waiting.contract}` : ""} is waiting for you` : ""}.`;
  return { summary, cards: items.length ? [{ type: "disputes", items }] : [], data: items };
}

async function savedFreelancers(account: Account): Promise<ToolOutput> {
  const result = await account.db.from("saved_freelancers").select("freelancer_user_id, created_at").eq("client_user_id", account.userId).order("created_at", { ascending: false }).limit(30);
  if (result.error) throw result.error;
  const people = await account.people(((result.data || []) as Row[]).map((row) => row.freelancer_user_id));
  const items = [...people.values()].filter((row) => row.profile_slug !== undefined).map((row) => ({ id: row.user_id, name: nameOf(row), headline: row.professional_title || null, rate: row.hourly_rate_minor != null ? usd(row.hourly_rate_minor) : null, rating: Number(row.average_rating || 0), contracts: Number(row.completed_contracts_count || 0), href: profileHref(row.profile_slug) }));
  account.remember({ shown: "list", list: { kind: "freelancers", items: items.slice(0, 10).map((row) => ({ id: row.id, label: row.name })) } });
  return { summary: items.length ? `You've saved ${items.length} freelancer${items.length === 1 ? "" : "s"}. Want me to invite one to a task?` : "You haven't saved any freelancers yet.", cards: items.length ? [{ type: "freelancers", items }, { type: "link", label: "Saved talent", href: "/app/saved-talent" }] : [], data: items };
}

async function findFreelancer(account: Account, name: unknown) {
  const text = String(name || "").trim();
  if (text.length < 2) throw new NeedsChoice("Which freelancer? Tell me their name.");
  const result = await account.db.rpc("search_freelancers", { p_query: text, p_page_size: 6 });
  if (result.error) throw new NeedsChoice(plain(result.error, "I couldn't search for freelancers right now."));
  const rows = ((result.data || []) as Row[]).map((row): Row => ({ ...row, id: row.user_id }));
  const found = resolveEntity(text, rows, (row) => row.display_name);
  if (found.status === "found") return found.item;
  if (found.status === "ambiguous") throw new NeedsChoice("Which freelancer do you mean?", [choicesCard("Which freelancer?", found.options.map((row) => ({ label: `${row.display_name} · ${row.professional_title || ""}`, message: account.retry({ freelancer: row.display_name, name: row.display_name }) })))]);
  throw new NeedsChoice(`I couldn't find a freelancer called “${text.slice(0, 60)}”.`);
}

async function freelancerProfile(account: Account, input: Row): Promise<ToolOutput> {
  // An applicant Ora just showed: their bid and rank matter more than the public profile alone.
  const applied = account.memory.applicants?.items.find((row) => row.name.toLowerCase() === String(input.name || "").trim().toLowerCase());
  let row: Row;
  try {
    row = await findFreelancer(account, input.name);
  } catch (error) {
    if (!(error instanceof NeedsChoice) || !applied?.freelancerId) throw error;
    row = (await account.people([applied.freelancerId])).get(applied.freelancerId) || { user_id: applied.freelancerId, display_name: applied.name };
  }
  const name = String(row.display_name || input.name || "This freelancer");
  const card = {
    type: "profile", id: row.user_id, name, headline: row.professional_title || null, rate: row.hourly_rate_minor != null ? usd(row.hourly_rate_minor) : null, rating: Number(row.average_rating || 0),
    contracts: Number(row.completed_contracts_count || 0), level: row.experience_level || null, availability: row.availability_status || null, location: row.public_location || null, verified: Boolean(row.is_verified), skills: (row.skill_names || []).slice(0, 10), href: profileHref(row.profile_slug),
  };
  const bid = applied && account.memory.applicants?.items.find((item) => item.freelancerId === row.user_id || item.name === applied.name);
  const rank = bid ? (account.memory.applicants!.items.indexOf(bid) + 1) : 0;
  account.remember({ freelancer: { name, freelancerId: row.user_id, proposalId: bid?.proposalId, amount: bid?.amount ?? null, taskTitle: bid?.taskTitle } });
  const record = card.contracts ? `rated ${card.rating.toFixed(1)}★ across ${card.contracts} contract${card.contracts === 1 ? "" : "s"}` : "new to GoWorkora, so there's no track record yet";
  let summary = `${bold(name)}${card.headline ? ` is a ${String(card.headline).replace(/^(a|an)\s+/i, "")}` : ""}${card.headline ? "," : " is"} ${record}.`;
  if (bid && bid.amount != null) summary += ` ${firstOf(name)} bid ${bold(money(bid.amount))} on ${bid.taskTitle ? bold(bid.taskTitle) : "your task"}${rank ? ` and ranked #${rank} ${MODE_LABELS[account.memory.applicants!.mode] ? `for ${MODE_LABELS[account.memory.applicants!.mode].toLowerCase()}` : ""}` : ""}.`;
  const cards: Card[] = [card];
  if (bid?.proposalId) cards.push({ type: "link", label: "Open their proposal", href: proposalHref(bid.proposalId) });
  if (bid) cards.push(choicesCard("", [
    { label: `Hire ${firstOf(name)}`, message: `Send an offer to ${name}${bid.amount ? ` for $${bid.amount}` : ""} on ${bid.taskTitle || "this"}` },
    { label: "Draft a message", message: `Draft a message to ${name}` },
  ]));
  return { summary: summary.replace(/\s+\./g, "."), cards, data: { ...card, bid: bid?.amount ?? null, rank: rank || null } };
}

// -- Searching the whole account -------------------------------------------
/**
 * Looks for the client's words across everything Ora can read for them:
 * tasks, contracts, milestones, freelancers (hired or applied),
 * conversations, saved notes and help. When one task, contract or
 * freelancer clearly matches, its details are read too, so a bare
 * "Harbour poster?" gets an answer rather than a list.
 */
async function searchAccount(account: Account, input: Row): Promise<ToolOutput> {
  const query = String(input.query || account.message).slice(0, 200);
  const terms = searchTerms(query);
  if (!terms.length) return { summary: "What should I look for? Name a task, a freelancer, a contract or a period like “last month”.", cards: [], data: { error: "empty" } };
  const [tasks, contracts, milestones, proposals, conversations] = await Promise.all([account.tasks(), account.contracts(), account.milestones(), account.proposals(), account.conversations()]);
  const people = await account.people([...contracts.map((row) => row.freelancer_user_id), ...proposals.map((row) => row.freelancer_user_id)]);
  const contractById = new Map(contracts.map((row) => [row.id, row]));
  const hits: SearchHit[] = [];
  const add = (hit: Omit<SearchHit, "score">, detail = "") => { const score = searchScore(terms, hit.title, `${hit.detail || ""} ${detail}`); if (score > 0) hits.push({ ...hit, score }); };
  for (const task of tasks) add({ kind: "task", title: task.title, detail: TASK_LABELS[task.status] || task.status, href: taskHref(task.slug), message: `Tell me about the task ${task.title}` });
  for (const contract of contracts) {
    const who = nameOf(people.get(contract.freelancer_user_id));
    add({ kind: "contract", title: contract.title, detail: [who, String(contract.status).replace(/_/g, " ")].filter(Boolean).join(" · "), href: contractHref(contract.id), message: `Status of the contract ${contract.title}` });
  }
  for (const milestone of milestones) {
    const contract = contractById.get(milestone.contract_id);
    add({ kind: "milestone", title: milestone.title, detail: [MILESTONE_LABELS[milestone.status] || milestone.status, moneyMinor(milestone.amount_minor), contract?.title].filter(Boolean).join(" · "), href: contractHref(milestone.contract_id), message: `Status of the contract ${contract?.title || ""}` });
  }
  const hired = new Set(contracts.map((row) => row.freelancer_user_id));
  for (const [id, person] of people) {
    const name = nameOf(person);
    if (!name) continue;
    add({ kind: "freelancer", title: name, detail: hired.has(id) ? "You've hired them" : "Applied to your task", href: profileHref(person.profile_slug), message: hired.has(id) ? `How much have I paid ${name}` : `Who is ${name}` }, String(person.professional_title || ""));
  }
  for (const row of conversations) {
    const name = row.other_display_name || row.subject || "Conversation";
    add({ kind: "conversation", title: name, detail: String(row.last_message_body || "").slice(0, 100), href: conversationHref(row.conversation_id), message: `Show my messages with ${name}` }, String(row.subject || ""));
  }
  for (const note of account.longTerm.notes) add({ kind: "note", title: note.body, detail: "Saved note" });
  const help = searchHelp(query);
  if (help.article && help.score >= 2) hits.push({ kind: "help", title: help.article.title, detail: "GoWorkora help", score: 2, message: `Explain ${help.article.title.replace(/[“”]/g, "")}` });
  const top = rankHits(hits).slice(0, 8);
  const cards: Card[] = top.length ? [{ type: "results", title: "Found in your account", items: top.map((hit) => ({ kind: hit.kind, title: hit.title, detail: hit.detail, href: hit.href })) }] : [choicesCard("Try one of these:", [{ label: "What needs my attention?", message: "What needs my attention?" }, { label: "Show my tasks", message: "Show my tasks" }, { label: "How much have I spent this month?", message: "How much have I spent this month?" }])];
  let summary = searchReply(query, top);
  // One clear winner: read its details as well.
  const [best, next] = top;
  if (best && (!next || best.score > next.score || (best.score === next.score && best.kind !== next.kind && SEARCH_RANK.indexOf(best.kind) < SEARCH_RANK.indexOf(next.kind) && best.kind === "freelancer")) && ["task", "contract", "freelancer", "help"].includes(best.kind)) {
    const follow = best.kind === "task" ? ["task_details", { task: best.title }] : best.kind === "contract" ? ["contract_details", { contract: best.title }] : best.kind === "freelancer" ? ["freelancer_profile", { name: best.title }] : ["search_help", { query }];
    try {
      account.step(stepLabel(follow[0] as string, follow[1] as Row));
      const detail = await READS[follow[0] as string](account, follow[1] as Row);
      return { summary: `${summary}\n\n${detail.summary}`, cards: [...detail.cards.filter((card) => card.type !== "choices"), ...cards], data: { hits: top, detail: detail.data } };
    } catch (error) {
      if (!(error instanceof NeedsChoice)) throw error;
    }
  }
  const options = top.filter((hit) => hit.message).slice(0, 4).map((hit) => ({ label: hit.title.slice(0, 60), message: hit.message! }));
  if (options.length) cards.push(choicesCard("Open one:", options));
  if (!top.length) summary = searchReply(query, []);
  return { summary, cards, data: { hits: top } };
}

// -- Knowledge, advice and drafting (no money, no writes) -------------------
function searchHelpTool(account: Account, input: Row): ToolOutput {
  const found = searchHelp(String(input.query || account.message));
  if (!found.article) return { summary: "I don't have a help article on that. I can explain fees, payments and escrow, automatic release, disputes, refunds, Sparks, invitations, hourly timesheets, company roles and reviews.", cards: [], data: { found: false } };
  const article = found.article;
  const cards: Card[] = article.links.slice(0, 2).map((link) => ({ type: "link", label: link.label, href: link.href }));
  if (found.related.length) cards.push(choicesCard("Related:", found.related.map((item) => ({ label: item.title, message: `Explain ${item.title.replace(/[“”]/g, "")}` }))));
  return { summary: article.body, cards, data: { title: article.title, body: article.body } };
}

function priceAdviceTool(_account: Account, input: Row): ToolOutput {
  const advice = priceAdvice(String(input.work || ""));
  const unit = advice.engagement === "hourly" ? "/hr" : "";
  const range = `${money(advice.low)}–${money(advice.high)}${unit}`;
  // The same kind and size of work at each experience level, for the card.
  const kind = detectProjectType(String(input.work || "").toLowerCase());
  const quantity = kind ? parseQuantity(String(input.work || "").toLowerCase(), kind) : null;
  const levels = (["entry", "intermediate", "expert"] as const).map((level) => {
    const [low, high] = estimateBudget(kind, quantity, level, advice.engagement);
    return { level, low, high };
  });
  const what = advice.matched ? advice.label.toLowerCase() : "work like this";
  const summary = advice.matched
    ? `For ${what}, expect about ${bold(range)} from ${advice.level === "intermediate" ? "a mid-level" : advice.level === "expert" ? "an expert" : "an entry-level"} freelancer on GoWorkora. Experts charge more, and a clear “done means” checklist helps you get sharper quotes.`
    : `I don't have a specific benchmark for that, but general freelance work like this often runs ${bold(range)}. Tell me a little more about the scope and I can narrow it down.`;
  const mid = Math.round((advice.low + advice.high) / 2 / 50) * 50 || advice.low;
  return {
    summary,
    cards: [
      { type: "estimate", label: advice.label, engagement: advice.engagement, level: advice.level, low: advice.low, high: advice.high, levels, reason: advice.reason },
      choicesCard("", [{ label: "Create a task for this", message: `Create a task for ${advice.what.replace(/^(a|an)\s+/i, "a ")}, about $${mid}${unit}` }]),
    ],
    data: { range, level: advice.level, engagement: advice.engagement, matched: advice.matched },
  };
}

async function draftMessageTool(account: Account, input: Row): Promise<ToolOutput> {
  const person = String(input.person || "").trim();
  if (person.length < 2) throw new NeedsChoice("Who's the message for? Tell me their name.");
  const purpose: DraftPurpose = DRAFT_PURPOSES.includes(input.purpose) ? input.purpose : purposeFromText(account.message);
  // Prefer a real applicant or conversation partner, so the name is right and Send works.
  let name = person, taskTitle = String(input.task && !isDeictic(input.task) ? input.task : "");
  let applicant: { proposal: Row; task: Row; name: string } | null = null;
  try { applicant = await account.applicant(person, null); } catch { applicant = null; }
  if (applicant) { name = applicant.name; taskTitle = taskTitle || applicant.task?.title || ""; }
  const conversations = await account.conversations();
  const match = resolveEntity(name, conversations.map((row): Row => ({ ...row, id: row.conversation_id })), (row) => `${row.other_display_name || ""}`);
  const conversation = match.status === "found" ? match.item : match.status === "ambiguous" ? match.options[0] : null;
  if (conversation && !applicant) name = conversation.other_display_name || name;
  const written = typeof input.body === "string" && input.body.trim().length >= 10 ? input.body.trim().slice(0, 1500) : "";
  const body = written || draftMessageText(purpose, name, { task: taskTitle, details: typeof input.details === "string" ? input.details.slice(0, 300) : "" });
  account.remember({ freelancer: { name, freelancerId: applicant?.proposal.freelancer_user_id || conversation?.other_user_id || undefined, proposalId: applicant?.proposal.id, taskTitle: taskTitle || undefined } });
  const cards: Card[] = [{ type: "message_draft", to: name, body, canSend: Boolean(conversation), purpose }];
  if (purpose === "decline" && applicant && LIVE_PROPOSAL(applicant.proposal)) cards.push(choicesCard("", [{ label: `Also decline ${firstOf(name)}'s proposal`, message: `Decline ${name} for ${applicant.task.title}` }]));
  const summary = conversation
    ? `Here's a draft for ${bold(name)}. Change anything you like, then press Send — nothing goes out until you do.`
    : `Here's a draft for ${bold(name)}. You don't have a conversation with ${firstOf(name)} yet, so copy it into your first message.`;
  return { summary, cards, data: { to: name, body, canSend: Boolean(conversation) } };
}

// ---------------------------------------------------------------------------
// Action tools: prepare (resolve + check) and run (the existing RPC or
// payment function). Direct actions run at once; confirm actions and guarded
// actions the client did not ask for become a pending ora_actions row.
// ---------------------------------------------------------------------------
async function callFunction(account: Account, name: string, body: Row) {
  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: account.authorization, apikey: Deno.env.get("SUPABASE_ANON_KEY") || "" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as Row;
  if (!response.ok) throw new PublicError(typeof data.message === "string" ? data.message.slice(0, 300) : "The payment step could not be completed.", response.status >= 500 ? 502 : response.status, String(data.error || "payment_failed"));
  return data;
}

async function rpc(account: Account, name: string, params: Row, failure: string) {
  const result = await account.db.rpc(name, params);
  if (result.error) throw new PublicError(plain(result.error, failure), 409, "action_failed");
  return result.data as Row;
}

const PREPARE: Record<string, (account: Account, input: Row) => Promise<Prepared>> = {
  async fund_milestone(account, input) {
    const { milestone, contract } = await account.milestone(input.contract, input.milestone, "fund");
    const label = await account.contractLabel(contract);
    const freelancer = await account.freelancerName(contract);
    account.remember({ milestone: { id: milestone.id, title: milestone.title, contractId: contract.id, contract: contract.title, status: milestone.status, amount: usd(milestone.amount_minor) }, contract: { id: contract.id, title: contract.title, freelancer: freelancer || undefined } });
    return {
      title: `Fund ${milestone.title}`, amount: usd(milestone.amount_minor), summary: `Fund “${milestone.title}” (${moneyMinor(milestone.amount_minor)}) on ${label}`,
      lines: [{ label: "Contract", value: label }, { label: "Milestone", value: milestone.title }],
      payload: { milestoneId: milestone.id, contractId: contract.id, requestFirst: milestone.status === "draft" },
      facts: { milestone: milestone.title, amount: usd(milestone.amount_minor), freelancer, contract: contract.title },
    };
  },
  async release_milestone(account, input) {
    const { milestone, contract } = await account.milestone(input.contract, input.milestone, "release");
    const label = await account.contractLabel(contract);
    const freelancer = await account.freelancerName(contract);
    account.remember({ milestone: { id: milestone.id, title: milestone.title, contractId: contract.id, contract: contract.title, status: milestone.status, amount: usd(milestone.amount_minor) }, contract: { id: contract.id, title: contract.title, freelancer: freelancer || undefined } });
    return {
      title: `${milestone.status === "submitted" ? "Approve and release" : "Release"} ${milestone.title}`, amount: usd(milestone.amount_minor),
      summary: `${milestone.status === "submitted" ? "Approve the work and release" : "Release"} ${moneyMinor(milestone.amount_minor)} for “${milestone.title}” on ${label}`,
      lines: [{ label: "Contract", value: label }, { label: "Milestone", value: milestone.title }, { label: "Note", value: "Paid to the freelancer less their platform fee. Can't be reversed here." }],
      payload: { milestoneId: milestone.id, contractId: contract.id, approveFirst: milestone.status === "submitted" },
      facts: { milestone: milestone.title, amount: usd(milestone.amount_minor), freelancer: freelancer || undefined, contract: contract.title, draft: milestone.status === "submitted" },
    };
  },
  async send_offer(account, input) {
    const { proposal, task, name } = await account.applicant(input.freelancer, input.task);
    const hourly = task.engagement_type === "hourly";
    const amount = Number(input.amount) > 0 ? Math.round(Number(input.amount) * 100) / 100 : usd(hourly ? proposal.proposed_rate_minor : proposal.proposed_budget_minor);
    if (!(amount > 0)) throw new NeedsChoice(`How much should the offer to ${name} be? For example “offer ${name} $1,200”.`);
    const minor = Math.round(amount * 100);
    // The offer carries the client's default written agreement, as the offer form preselects it.
    const templates = await account.db.rpc("list_offer_templates", { p_proposal_id: proposal.id });
    const templateId = typeof templates.data?.default_template_id === "string" ? templates.data.default_template_id : null;
    const templateName = (templates.data?.templates || []).find((row: Row) => row.id === templateId)?.name;
    return {
      title: `Hire ${name}`, amount: hourly ? null : amount, summary: `Offer ${name} ${money(amount)}${hourly ? "/hr" : ""} for “${task.title}”`,
      lines: [{ label: "Task", value: task.title }, { label: "Freelancer", value: name }, ...(hourly ? [{ label: "Hourly rate", value: `${money(amount)}/hr USD` }] : []), ...(input.terms ? [{ label: "Terms", value: String(input.terms).slice(0, 200) }] : []), ...(templateName ? [{ label: "Agreement", value: String(templateName) }] : [])],
      payload: { proposalId: proposal.id, templateId, rateMinor: hourly ? minor : null, budgetMinor: hourly ? null : minor, terms: input.terms ? String(input.terms).slice(0, 2000) : null, href: proposalHref(proposal.id) },
      facts: { freelancer: name, amount, hourly, task: task.title },
    };
  },
  async add_milestone(account, input) {
    const contract = await account.contract(input.contract);
    if (!["active", "paused", "pending_funding"].includes(contract.status)) throw new NeedsChoice(`${bold(contract.title)} is ${String(contract.status).replace(/_/g, " ")}, so milestones can't be added to it.`);
    const amount = Math.round(Number(input.amount) * 100) / 100;
    if (!(amount > 0)) throw new NeedsChoice("How much is the milestone? For example “add a milestone called Testing for $300”.");
    const title = String(input.title || "").trim().slice(0, 160);
    if (title.length < 3) throw new NeedsChoice("What should the milestone be called?");
    const due = typeof input.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.due) ? `${input.due}T12:00:00Z` : null;
    const label = await account.contractLabel(contract);
    const freelancer = await account.freelancerName(contract);
    return {
      title: `Add milestone ${title}`, amount, summary: `Add milestone “${title}” (${money(amount)}) to ${label}`,
      lines: [{ label: "Contract", value: label }, { label: "Milestone", value: title }, ...(due ? [{ label: "Due", value: due.slice(0, 10) }] : [])],
      payload: { contractId: contract.id, title, amountMinor: Math.round(amount * 100), due },
      facts: { title, amount, freelancer: freelancer || undefined, contract: contract.title },
    };
  },
  async close_task(account, input) {
    const task = await account.task(input.task);
    account.remember({ task: { id: task.id, title: task.title, status: task.status } });
    return { title: `Close ${task.title}`, summary: `Close the task “${task.title}”`, lines: [{ label: "Task", value: task.title }, { label: "Effect", value: "No new applications. Existing contracts carry on." }], payload: { jobId: task.id, slug: task.slug }, facts: { task: task.title } };
  },
  async end_contract(account, input) {
    const contract = await account.contract(input.contract);
    const outcome = input.outcome === "cancelled" ? "cancelled" : "completed";
    const reason = String(input.reason || "").trim();
    if (outcome === "cancelled" && reason.length < 5) throw new NeedsChoice("Why are you cancelling? Both sides see the reason. For example “cancel this contract because the project is on hold”.");
    const label = await account.contractLabel(contract);
    const freelancer = await account.freelancerName(contract);
    return {
      title: `${outcome === "cancelled" ? "Cancel" : "Complete"} ${contract.title}`, summary: `${outcome === "cancelled" ? "Cancel" : "Complete"} the contract ${label}`,
      lines: [{ label: "Contract", value: label }, ...(reason ? [{ label: "Reason", value: reason.slice(0, 200) }] : [])],
      payload: { contractId: contract.id, outcome, reason: reason || null },
      facts: { contract: contract.title, freelancer: freelancer || undefined, outcome },
    };
  },
  async decline_applicant(account, input) {
    const { proposal, task, name } = await account.applicant(input.freelancer, input.task);
    return { title: `Decline ${name}`, summary: `Decline ${name}'s proposal on “${task.title}”`, lines: [{ label: "Task", value: task.title }, { label: "Applicant", value: name }], payload: { proposalId: proposal.id, reason: input.reason ? String(input.reason).slice(0, 500) : null }, facts: { freelancer: name, task: task.title } };
  },
  async send_message(account, input) {
    const conversation = await conversationWith(account, input.person);
    const body = String(input.body || "").trim().slice(0, 4000);
    if (!body) throw new NeedsChoice("What should the message say?");
    account.remember({ freelancer: { name: conversation.other_display_name, freelancerId: conversation.other_user_id || undefined } });
    return { title: `Message ${conversation.other_display_name}`, summary: `Send “${body.slice(0, 80)}” to ${conversation.other_display_name}`, lines: [{ label: "To", value: conversation.other_display_name }, { label: "Message", value: body.slice(0, 200) }], payload: { conversationId: conversation.conversation_id, body, name: conversation.other_display_name }, facts: { freelancer: conversation.other_display_name, body } };
  },
  async invite_freelancer(account, input) {
    const freelancer = await findFreelancer(account, input.freelancer);
    const task = await account.task(input.task);
    if (task.status !== "published") throw new NeedsChoice(`${bold(task.title)} isn't open, so no one can be invited to it yet.`);
    const message = String(input.message || `Hi ${freelancer.display_name}, I'd like to invite you to apply to my task “${task.title}”.`).slice(0, 1000);
    return { title: `Invite ${freelancer.display_name}`, summary: `Invite ${freelancer.display_name} to “${task.title}”`, lines: [{ label: "Freelancer", value: freelancer.display_name }, { label: "Task", value: task.title }, { label: "Note", value: message.slice(0, 200) }], payload: { jobId: task.id, freelancerId: freelancer.user_id, name: freelancer.display_name, title: task.title, message }, facts: { freelancer: freelancer.display_name, task: task.title } };
  },
  async publish_task(account, input) {
    const task = await account.task(input.task || "latest_draft", { purpose: "publish" });
    if (task.status !== "draft" && task.status !== "paused") throw new NeedsChoice(`${bold(task.title)} is already ${(TASK_LABELS[task.status] || task.status).toLowerCase()}.`);
    account.remember({ task: { id: task.id, title: task.title, status: task.status } });
    return { title: `Publish ${task.title}`, summary: `Publish the task “${task.title}”`, lines: [{ label: "Task", value: task.title }], payload: { jobId: task.id, slug: task.slug, title: task.title }, facts: { task: task.title } };
  },
  async shortlist_applicant(account, input) {
    if (input.remove) throw new NeedsChoice("A shortlisted proposal stays on the shortlist on GoWorkora. If you no longer want this applicant, ask me to decline them instead.");
    const { proposal, task, name } = await account.applicant(input.freelancer, input.task);
    if (proposal.status === "shortlisted") throw new NeedsChoice(`${bold(name)} is already on your shortlist for ${bold(task.title)}.`);
    return { title: `Shortlist ${name}`, summary: `Shortlist ${name} on “${task.title}”`, lines: [], payload: { proposalId: proposal.id, name, title: task.title, href: proposalHref(proposal.id) }, facts: { freelancer: name, task: task.title } };
  },
  async request_revision(account, input) {
    const { milestone, contract } = await account.milestone(input.contract, input.milestone, "revise");
    const note = String(input.note || "").trim();
    if (note.length < 5) throw new NeedsChoice("What should the freelancer change? Add a short note, for example “request a revision on Wireframes: make the header smaller”.");
    return { title: `Request a revision on ${milestone.title}`, summary: `Ask for a revision on “${milestone.title}”`, lines: [], payload: { milestoneId: milestone.id, contractId: contract.id, note: note.slice(0, 1000), title: milestone.title }, facts: { milestone: milestone.title } };
  },
  async add_todo(account, input) {
    const title = String(input.title || "").trim().slice(0, 200);
    if (title.length < 2) throw new NeedsChoice("What's the to-do? For example “add a to-do: set up staging to this contract”.");
    let milestone: Row, contract: Row;
    if (input.milestone && !/^next$/i.test(String(input.milestone))) ({ milestone, contract } = await account.milestone(input.contract, input.milestone, "any"));
    else {
      contract = await account.contract(input.contract || "this");
      const own = (await account.milestones()).filter((row) => row.contract_id === contract.id);
      const open = own.find((row) => ["in_progress", "funded", "revision_requested", "submitted", "awaiting_funding", "draft"].includes(row.status));
      if (!open) throw new NeedsChoice(`${bold(contract.title)} has no open milestone to add a to-do to.`);
      milestone = open;
    }
    return { title: `Add to-do`, summary: `Add the to-do “${title}” to ${contract.title}`, lines: [], payload: { milestoneId: milestone.id, contractId: contract.id, title, milestone: milestone.title, contract: contract.title }, facts: { title } };
  },
};

const RUN: Record<string, (account: Account, payload: Row, actionId: string) => Promise<RunResult>> = {
  async catalog_action(account, payload) {
    const entry = catalogEntry(payload.name, payload.role as Role);
    if (!entry?.change) throw new PublicError("This action is no longer available. Ask Ora again.", 409, "action_failed");
    const checked = checkArgs(entry, payload.args);
    if ("problem" in checked) throw new PublicError(checked.problem, 409, "action_failed");
    const result = await writeCatalog(account, entry, checked.args);
    if (result.error) throw new PublicError(plain(result.error, "That didn't go through."), 409, "action_failed");
    return { summary: "Done — that's saved.", cards: [] };
  },
  async fund_milestone(account, payload, actionId) {
    if (payload.requestFirst) {
      const current = await account.db.from("milestones").select("status").eq("id", payload.milestoneId).maybeSingle();
      if (current.data?.status === "draft") await rpc(account, "change_milestone_state", { p_milestone_id: payload.milestoneId, p_new_status: "awaiting_funding", p_reason: null }, "I couldn't request funding for this milestone.");
    }
    const result = await callFunction(account, "stripe-fund-milestone", { milestoneId: payload.milestoneId, idempotencyKey: downstreamKey("fund", actionId) });
    if (result.status === "succeeded") return { summary: "Good news — this milestone is already funded.", cards: [{ type: "link", label: "Open the contract", href: contractHref(payload.contractId) }] };
    if (typeof result.checkoutUrl !== "string" || !/^https:\/\/checkout\.stripe\.com\//.test(result.checkoutUrl)) throw new PublicError("Stripe did not return a checkout page. Try again.", 502, "checkout_missing");
    return { summary: "Taking you to Stripe's secure checkout (test mode). The milestone shows as funded as soon as the payment goes through.", cards: [{ type: "link", label: "Continue to Stripe checkout", href: result.checkoutUrl }], redirectUrl: result.checkoutUrl };
  },
  async release_milestone(account, payload, actionId) {
    if (payload.approveFirst) {
      const current = await account.db.from("milestones").select("status").eq("id", payload.milestoneId).maybeSingle();
      if (current.data?.status === "submitted") await rpc(account, "change_milestone_state", { p_milestone_id: payload.milestoneId, p_new_status: "approved", p_reason: null }, "I couldn't approve this milestone.");
    }
    try {
      await callFunction(account, "stripe-release-milestone", { milestoneId: payload.milestoneId, idempotencyKey: downstreamKey("release", actionId) });
    } catch (error) {
      // The approval stands; only the payout step failed, and it can be retried from the contract.
      const reason = error instanceof PublicError ? error.message : "The payment step could not be completed.";
      throw new PublicError(`${payload.approveFirst ? "The work is approved, but the payment wasn't released: " : ""}${reason} You can retry from the contract page.`, 409, "release_failed");
    }
    return { summary: "Done — the payment is on its way to the freelancer.", cards: [{ type: "link", label: "Open the contract", href: contractHref(payload.contractId) }] };
  },
  async send_offer(account, payload) {
    await rpc(account, "send_proposal_offer", { p_proposal_id: payload.proposalId, p_offered_rate_minor: payload.rateMinor, p_offered_budget_minor: payload.budgetMinor, p_estimated_duration: null, p_terms: payload.terms, ...(payload.templateId ? { p_template_id: payload.templateId } : {}) }, "I couldn't send the offer.");
    return { summary: "Offer sent. The contract starts as soon as they accept.", cards: [{ type: "link", label: "Open the proposal", href: payload.href }] };
  },
  async add_milestone(account, payload) {
    await rpc(account, "create_contract_milestone", { p_contract_id: payload.contractId, p_title: payload.title, p_description: "", p_amount_minor: payload.amountMinor, p_due_at: payload.due }, "I couldn't add the milestone.");
    return { summary: `Added ${bold(payload.title)} as a draft milestone. Fund it whenever you're ready.`, cards: [{ type: "link", label: "Open the contract", href: contractHref(payload.contractId) }] };
  },
  async close_task(account, payload) {
    await rpc(account, "change_job_status", { p_job_id: payload.jobId, p_new_status: "closed" }, "I couldn't close the task.");
    return { summary: "Closed — no one else can apply to this task.", cards: [{ type: "link", label: "Open the task", href: taskHref(payload.slug) }] };
  },
  async end_contract(account, payload) {
    await rpc(account, "change_contract_state", { p_contract_id: payload.contractId, p_new_status: payload.outcome, p_reason: payload.reason }, "I couldn't change the contract.");
    return { summary: payload.outcome === "cancelled" ? "The contract is cancelled." : "Contract complete — you can leave a review now.", cards: [{ type: "link", label: "Open the contract", href: contractHref(payload.contractId) }] };
  },
  async decline_applicant(account, payload) {
    await rpc(account, "reject_proposal", { p_proposal_id: payload.proposalId, p_reason: payload.reason }, "I couldn't decline the proposal.");
    return { summary: "Done — the proposal is declined.", cards: [] };
  },
  async send_message(account, payload) {
    await rpc(account, "send_conversation_message", { p_conversation_id: payload.conversationId, p_body: payload.body, p_client_generated_id: crypto.randomUUID(), p_reply_to_message_id: null, p_attachments: [] }, "I couldn't send the message.");
    return { summary: `Sent to ${bold(payload.name)}.`, cards: [{ type: "link", label: "Open the conversation", href: conversationHref(payload.conversationId) }] };
  },
  async invite_freelancer(account, payload) {
    await rpc(account, "create_job_invitation", { p_job_id: payload.jobId, p_freelancer_user_id: payload.freelancerId, p_message: payload.message, p_expires_at: null }, "I couldn't send the invitation.");
    return { summary: `Invited ${bold(payload.name)} to apply to ${bold(payload.title)}.`, cards: [{ type: "link", label: "Invitations", href: "/app/invitations" }] };
  },
  async publish_task(account, payload) {
    const result = await account.db.rpc("change_job_status", { p_job_id: payload.jobId, p_new_status: "published" });
    if (result.error) {
      const message = /incomplete/i.test(result.error.message || "") ? "It isn't complete yet: open the editor to fill in the missing details." : plain(result.error, "I couldn't publish the task.");
      throw new PublicError(message, 409, "action_failed");
    }
    account.forget("tasks");
    return { summary: `${bold(payload.title)} is live in Find work.`, cards: [{ type: "link", label: "Open the task", href: taskHref(payload.slug) }] };
  },
  async shortlist_applicant(account, payload) {
    await rpc(account, "change_proposal_status", { p_proposal_id: payload.proposalId, p_new_status: "shortlisted" }, "I couldn't update the shortlist.");
    return { summary: `${bold(payload.name)} is on your shortlist for ${bold(payload.title)}.`, cards: [{ type: "link", label: "Open the proposal", href: payload.href }] };
  },
  async request_revision(account, payload) {
    await rpc(account, "change_milestone_state", { p_milestone_id: payload.milestoneId, p_new_status: "revision_requested", p_reason: payload.note }, "I couldn't request a revision.");
    return { summary: `I've asked for a revision on ${bold(payload.title)}.`, cards: [{ type: "link", label: "Open the contract", href: contractHref(payload.contractId) }] };
  },
  async add_todo(account, payload) {
    await rpc(account, "save_contract_task", { p_milestone_id: payload.milestoneId, p_title: payload.title, p_details: "", p_estimate_hours: null, p_task_id: null }, "I couldn't add the to-do.");
    return { summary: `Added ${bold(payload.title)} to the work board on ${payload.contract} (${payload.milestone}).`, cards: [{ type: "link", label: "Open the work board", href: contractHref(payload.contractId) }] };
  },
};

// ---------------------------------------------------------------------------
// Creating a task: the hiring assistant writes the post, it is saved as a
// draft through save_client_job (as the client, like the job editor), and a
// hiring-assistant chat keeps the full draft card so the client can refine
// it at /app/assistant?thread=<id> or open the editor.
// ---------------------------------------------------------------------------
async function createTaskDraft(account: Account, input: Row, ai: AiState): Promise<ToolOutput> {
  const description = String(input.description || account.message).trim().slice(0, 3000);
  if (description.length < 8) throw new NeedsChoice("What do you need done? One or two sentences is enough, with a budget if you have one.");
  const skills = await account.db.from("skills").select("id, name, category").eq("is_active", true).order("name");
  if (skills.error) throw skills.error;
  const catalog = (skills.data || []) as CatalogSkill[];
  let draft: Draft = rulesDraft(description, catalog);
  let source: "ai" | "rules" = "rules";
  if (ai.apiKey && await ai.allowed()) {
    try {
      const client = new Anthropic({ apiKey: ai.apiKey, timeout: 120_000, maxRetries: 1 });
      const response = await client.beta.messages.create({
        stream: false, model: ASSISTANT_MODEL, max_tokens: 16000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", system: DRAFT_SYSTEM,
        output_config: { effort: "medium", format: { type: "json_schema", schema: DRAFT_SCHEMA } },
        messages: [{ role: "user", content: draftPrompt({ turns: [], message: description, previous: null, catalog, followUpsAsked: MAX_FOLLOW_UP_ROUNDS }) }],
      });
      await ai.log(response);
      const block = response.content.find((item) => item.type === "text");
      const text = block && "text" in block ? block.text : "";
      if (response.stop_reason === "end_turn" && text) { draft = normaliseDraft(JSON.parse(text).draft, catalog, draft); source = "ai"; }
    } catch (error) {
      console.error("ask-ora: task draft fell back to rules", error instanceof Anthropic.APIError ? { status: error.status } : String(error).slice(0, 160));
      await ai.log(null);
    }
  }
  const { params, skillIds } = draftToJobParams(draft, catalog);
  if (!skillIds.length) throw new NeedsChoice("I couldn't match any skills for that. Say a little more about the work, for example the tools or the kind of result you want.");
  const saved = await account.db.rpc("save_client_job", params);
  if (saved.error) throw new PublicError(plain(saved.error, "I couldn't save the task draft."), 409, "action_failed");
  const job = saved.data as Row;
  account.forget("tasks");
  // Keep the structured brief with the task (contract plans start from it) and
  // the full draft in a hiring-assistant chat owned by this client.
  const brief = { project_type: draft.project_type, deliverables: draft.deliverables, must_have: draft.must_have, client_provides: draft.client_provides, out_of_scope: draft.out_of_scope, milestones: draft.milestones, done_means: draft.done_means, source };
  const [stored, thread] = await Promise.all([
    account.service.from("jobs").update({ ai_brief: brief }).eq("id", job.id).eq("client_user_id", account.userId),
    account.service.from("ai_assistant_threads").insert({ owner_user_id: account.userId, title: draft.title.slice(0, 160), draft, draft_source: source, job_id: job.id, status: "open" }).select("id").single(),
  ]);
  if (stored.error) console.error("ask-ora: brief not stored", { code: stored.error.code });
  let threadId: string | null = null;
  if (!thread.error) {
    threadId = thread.data.id;
    await account.service.from("ai_assistant_messages").insert([
      { thread_id: threadId, role: "user", kind: "chat", content: description },
      { thread_id: threadId, role: "assistant", kind: "draft", content: "Here is your draft task post, written by Ora. It is saved as a draft; edit it here or in the full form, then post it.", payload: { draft }, source },
    ]);
  }
  account.remember({ task: { id: job.id, title: job.title, status: job.status || "draft" } });
  const card = { type: "draft", jobId: job.id, threadId, title: job.title, status: job.status, budget: budgetText(draft), skills: draft.skills.slice(0, 8), href: editHref(job.slug), assistantHref: threadId ? assistantHref(threadId) : null };
  return { summary: `I've drafted ${bold(job.title)} and saved it as a draft — nothing is public yet. Have a look, and say “post it” when you're happy.`, cards: [card, choicesCard("", [{ label: "Post it", message: "Post it" }, { label: "Show my drafts", message: "Show my draft tasks" }])], data: { jobId: job.id, title: job.title, budget: card.budget, skills: card.skills, status: job.status } };
}

// ---------------------------------------------------------------------------
// Tool dispatcher shared by Claude and the rule-based router.
// ---------------------------------------------------------------------------
type AiResponse = { model?: string; stop_reason?: string | null; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } } | null;
// model: the one the admin chose for Ora (client_ai_entitlement().ora_model).
type AiState = { apiKey?: string; model: string; allowed: () => Promise<boolean>; log: (response: AiResponse) => Promise<void> };

const READS: Record<string, (account: Account, input: Row) => Promise<ToolOutput> | ToolOutput> = {
  account_overview: accountOverview, list_tasks: listTasks, task_details: taskDetails, rank_applicants: rankApplicantsTool, list_invitations: listInvitations,
  list_contracts: listContracts, contract_details: contractDetails, spending_summary: spendingSummary, list_transactions: listTransactions, unread_messages: unreadMessages,
  spending_breakdown: spendingBreakdown, activity_summary: activitySummary, upcoming_due: upcomingDue, search_account: searchAccount,
  messages_with: messagesWith, list_reviews: listReviews, disputes_and_changes: disputesAndChanges, saved_freelancers: savedFreelancers, freelancer_profile: freelancerProfile,
  search_help: searchHelpTool, price_advice: priceAdviceTool, draft_message: draftMessageTool,
};

async function createPending(account: Account, conversationId: string, kind: string, prepared: Prepared): Promise<ToolOutput> {
  const created = await account.service.from("ora_actions").insert({ conversation_id: conversationId, user_id: account.userId, kind, summary: prepared.summary.slice(0, 500), payload: prepared.payload }).select("id, expires_at").single();
  if (created.error) throw created.error;
  const card = confirmCard({ actionId: created.data.id, kind, title: prepared.title, lines: prepared.lines, amount: prepared.amount ?? null, expiresAt: created.data.expires_at });
  return {
    summary: confirmReply(kind, prepared.facts),
    cards: [card], data: { pending_confirmation: true, summary: prepared.summary, button: card.confirmLabel }, pendingAction: { id: created.data.id, kind, summary: prepared.summary, expiresAt: created.data.expires_at },
  };
}

/** Runs one confirmed catalog change with the person's own session. */
async function writeCatalog(account: Account, entry: CatalogEntry, args: Row): Promise<{ error: { code?: string; message?: string } | null }> {
  if (entry.via === "rpc") return await account.db.rpc(entry.name, args);
  const owned = entry.owner ? { [entry.owner]: account.userId } : {};
  if (entry.via === "insert") return await account.db.from(entry.table!).insert({ ...args, ...owned });
  const { [entry.key || "id"]: key, ...fields } = args;
  let query = entry.via === "update" ? account.db.from(entry.table!).update(fields) : account.db.from(entry.table!).delete();
  if (entry.key) query = query.eq(entry.key, key);
  if (entry.owner) query = query.eq(entry.owner, account.userId);
  if (!entry.key && !entry.owner) return { error: { message: "This change has no row to apply to." } };
  // No row changed means it isn't theirs (row-level security) or no longer exists.
  const result = await query.select(entry.key || entry.owner!);
  if (result.error) return result;
  return Array.isArray(result.data) && result.data.length ? { error: null } : { error: { code: "P0002", message: "That item wasn't found in your account." } };
}

/** Reads one catalog entry with the client's own session: row-level security decides the rows. */
async function readCatalog(account: Account, entry: CatalogEntry, args: Row) {
  if (entry.via === "select") {
    let query = account.db.from(entry.table!).select(entry.columns!.join(", "));
    for (const [column, value] of Object.entries(args.filters as Row)) query = query.eq(column, value);
    if (entry.owner) query = query.eq(entry.owner, account.userId);
    const result = await query.order(entry.order!, { ascending: ["sequence", "name", "sort_order"].includes(entry.order!) }).limit(Number(args.limit));
    if (result.error) throw new PublicError(plain(result.error, "I couldn't read that."), 409, "action_failed");
    return result.data;
  }
  const result = await account.db.rpc(entry.name, args);
  if (result.error) throw new PublicError(plain(result.error, "I couldn't read that."), 409, "action_failed");
  return result.data;
}

// find_actions / run_action: the vetted catalog of the app's own actions.
async function catalogTool(account: Account, conversationId: string, name: string, input: Row): Promise<ToolOutput> {
  const role = account.role;
  if (name === "find_actions") {
    const actions = findActions(input.query, role, 8, account.permissions);
    return { summary: actions.length ? `Found ${actions.length} matching actions.` : "Nothing in the action list matches that.", cards: [], data: { actions } };
  }
  const entry = catalogEntry(input.name, role);
  if (!entry) return { summary: "That action isn't available.", cards: [], data: { error: "Unknown action. Call find_actions first and use a name it returns." } };
  const checked = checkArgs(entry, input.args);
  if ("problem" in checked) return { summary: checked.problem, cards: [], data: { error: checked.problem } };
  if (!entry.change) return { summary: entry.says, cards: [], data: { rows: await readCatalog(account, entry, checked.args) } };
  const output = await createPending(account, conversationId, "catalog_action", {
    title: entry.says.replace(/\.$/, ""), lines: changeLines(entry, checked.args), summary: entry.says,
    payload: { name: entry.name, role, args: checked.args }, facts: {},
  });
  // The panel asks for a fresh authenticator code before confirming these.
  if (entry.stepUp) output.cards = output.cards.map((card) => card.type === "confirm" ? { ...card, stepUp: true } : card);
  return output;
}

async function executeTool(account: Account, conversationId: string, name: string, input: Row, ai: AiState): Promise<ToolOutput> {
  const def = TOOL_BY_NAME.get(name);
  if (!def) return { summary: "I can't do that yet.", cards: [] };
  account.tool = name;
  account.input = input || {};
  account.step(stepLabel(name, input || {}));
  if (!account.firstTool) { account.firstTool = name; account.firstInput = input || {}; }
  try {
    // Each answer and action is kept in the chat's memory with the tool and
    // input behind it ("what did you say I spent?", "what have we done?").
    if (name === "find_actions" || name === "run_action") {
      const output = await catalogTool(account, conversationId, name, input || {});
      account.memory = recordAnswer(account.memory, { tool: name === "run_action" ? String(input?.name || name) : name, input, text: output.summary, ...(output.pendingAction ? { status: "pending", actionId: output.pendingAction.id } : {}) });
      return output;
    }
    if (READS[name]) {
      const output = await READS[name](account, input || {});
      account.remember({ last: { tool: name, input: input || {} } });
      if (!(output.data as Row | undefined)?.error) account.memory = recordAnswer(account.memory, { tool: name, input, text: output.summary });
      return output;
    }
    if (name === "remember_note" || name === "forget_note") {
      const output = await noteTool(account, conversationId, name, input || {});
      if (!(output.data as Row | undefined)?.error) account.memory = recordAnswer(account.memory, { tool: name, input, text: output.summary, status: "done" });
      return output;
    }
    if (name === "create_task_draft") {
      const output = await createTaskDraft(account, input || {}, ai);
      account.memory = recordAnswer(account.memory, { tool: name, input, text: output.summary, status: "done" });
      return output;
    }
    const prepared = await PREPARE[name](account, input || {});
    // Money and irreversible changes always wait for the client. Messages,
    // invitations and publishing wait too unless the client's own latest
    // message asked for exactly that, and so does anything whose person or
    // item came from conversation memory ("shortlist her").
    if (def.confirm || account.viaMemory || (def.guard && !clientAsked(def.guard, account.message))) {
      const output = await createPending(account, conversationId, name, prepared);
      account.memory = recordAnswer(account.memory, { tool: name, input, text: prepared.summary, status: "pending", actionId: output.pendingAction?.id });
      return output;
    }
    const result = await RUN[name](account, prepared.payload, crypto.randomUUID());
    account.memory = recordAnswer(account.memory, { tool: name, input, text: result.summary, status: "done" });
    return { summary: result.summary, cards: result.cards, data: { done: true, summary: result.summary } };
  } catch (error) {
    if (error instanceof NeedsChoice) return { summary: error.reply, cards: error.cards, data: { needs_input: error.reply } };
    if (error instanceof PublicError && error.status < 500) return { summary: error.message, cards: [{ type: "notice", tone: "error", text: error.message }], data: { error: error.message } };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Claude: a manual tool loop over the same tools, streaming its text.
// ---------------------------------------------------------------------------
type Answer = { text: string; cards: Card[]; pendingAction?: PendingAction; stopped?: boolean };

async function askClaude(account: Account, conversationId: string, history: { role: string; content: string }[], ai: AiState, emit: Emit, signal: AbortSignal): Promise<Answer | null> {
  const client = new Anthropic({ apiKey: ai.apiKey!, timeout: 120_000, maxRetries: 1 });
  const turns: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  // The prior turns of this conversation (the latest ~12 messages), so Claude follows the thread.
  for (const row of history) {
    const role = row.role === "assistant" ? "assistant" : "user";
    if (!turns.length && role === "assistant") continue;
    const last = turns[turns.length - 1];
    if (last && last.role === role && typeof last.content === "string") last.content += `\n\n${row.content}`;
    else turns.push({ role, content: row.content });
  }
  if (turns.length && turns[turns.length - 1].role === "user") turns.pop();
  const today = `Today is ${new Date().toISOString().slice(0, 10)} (UTC).`;
  const page = `${today} ${account.context.path ? `They are on the page ${account.context.path}${account.context.taskId ? ` (task ${account.context.taskId})` : ""}${account.context.contractId ? ` (contract ${account.context.contractId})` : ""}. "This task" or "this contract" means that one.` : "They are not on a task or contract page."}`;
  turns.push({ role: "user", content: [{ type: "text", text: page }, { type: "text", text: account.message }] });
  const note = memoryNote(account.memory);
  const remembered = longTermNote(account.longTerm);
  // The fixed part (tools + ORA_SYSTEM) is cached: later calls read it at a fraction of the price.
  const context = [note ? `Conversation context:\n${note}` : "", remembered ? `Long-term memory:\n${remembered}` : ""].filter(Boolean).join("\n\n");
  const system: Anthropic.Beta.Messages.BetaTextBlockParam[] = [{ type: "text", text: account.role === "admin" ? ORA_SYSTEM_ADMIN : account.role === "freelancer" ? ORA_SYSTEM_FREELANCER : ORA_SYSTEM, cache_control: { type: "ephemeral" } }, ...(context ? [{ type: "text" as const, text: context }] : [])];
  const cards: Card[] = [];
  let pendingAction: PendingAction | undefined;
  let text = "";
  let nudged = false;
  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      if (!await ai.allowed()) break;
      const stream = client.beta.messages.stream({
        model: ai.model, max_tokens: 16000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        system, thinking: { type: "adaptive" }, output_config: { effort: "medium" }, tools: claudeTools(account.role) as Anthropic.Beta.Messages.BetaTool[], messages: turns,
      }, { signal });
      // A round that ends in a tool call is Claude working, not answering: its
      // text ("let me find the contract…") is dropped, and only the answer is shown.
      let roundText = "";
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text) roundText += event.delta.text;
      }
      const response = await stream.finalMessage();
      await ai.log(response);
      if (response.stop_reason !== "tool_use" && roundText.trim()) {
        const piece = text ? `\n\n${roundText}` : roundText;
        text += piece;
        emit("delta", { text: piece });
      }
      if (response.stop_reason === "refusal") return text.trim() ? { text: text.trim().slice(0, 6000), cards, pendingAction } : null;
      if (response.stop_reason !== "tool_use") {
        // Tools ran but the turn ended without a word: ask once for the reply itself.
        if (!text.trim() && cards.length && !nudged && response.stop_reason === "end_turn") {
          nudged = true;
          const ask: Anthropic.Beta.Messages.BetaTextBlockParam = { type: "text", text: "Now answer the client in words, from what you found. If they asked for an action, call its tool." };
          const last = turns[turns.length - 1];
          if (response.content.length) turns.push({ role: "assistant", content: response.content }, { role: "user", content: [ask] });
          else last.content = [...(Array.isArray(last.content) ? last.content : [{ type: "text" as const, text: last.content }]), ask];
          continue;
        }
        return text.trim() ? { text: text.trim().slice(0, 6000), cards, pendingAction } : (cards.length ? { text: "", cards, pendingAction } : null);
      }
      // Pass the whole assistant turn back unchanged (thinking blocks included).
      turns.push({ role: "assistant", content: response.content });
      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const output = await executeTool(account, conversationId, block.name, (block.input || {}) as Row, ai);
        cards.push(...output.cards);
        if (output.pendingAction) pendingAction = output.pendingAction;
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify({ summary: output.summary, data: output.data ?? null }).slice(0, 12000) });
      }
      turns.push({ role: "user", content: results });
    }
  } catch (error) {
    // Stop pressed: keep what was finished. Any other failure after text went
    // out keeps that text too, rather than appending a second answer.
    if (signal.aborted) return { text: text.trim(), cards, pendingAction, stopped: true };
    if (text.trim()) { console.error("ask-ora: Claude stream ended early", String(error).slice(0, 160)); return { text: text.trim(), cards, pendingAction }; }
    throw error;
  }
  return text.trim() || cards.length ? { text: text.trim() || "Here's what I found.", cards, pendingAction } : null;
}

/** The rules path's finished text, sent a couple of words at a time. */
async function streamText(text: string, emit: Emit, signal: AbortSignal, live: boolean) {
  if (!live) return { sent: text, stopped: false };
  const pieces = text.match(/\S+\s*/g) || [];
  let sent = "";
  for (let index = 0; index < pieces.length; index += RULES_DELTA_WORDS) {
    if (signal.aborted) return { sent, stopped: true };
    const piece = pieces.slice(index, index + RULES_DELTA_WORDS).join("");
    sent += piece;
    emit("delta", { text: piece });
    await new Promise((resolve) => setTimeout(resolve, RULES_DELTA_YIELD_MS));
  }
  return { sent, stopped: signal.aborted };
}

// ---------------------------------------------------------------------------
// Handler.
// ---------------------------------------------------------------------------
async function ownConversation(supabase: ServiceClient, conversationId: unknown, userId: string) {
  if (!isUuid(conversationId)) throw new PublicError("Choose a conversation.", 400, "conversation_required");
  const row = await supabase.from("ora_conversations").select("id, user_id, title, state").eq("id", conversationId).eq("user_id", userId).maybeSingle();
  if (row.error) throw row.error;
  if (!row.data) throw new PublicError("This conversation could not be found.", 404, "conversation_missing");
  return row.data;
}

/** Saved notes and the client's other recent chats (newest first, 180 days at most). */
async function loadLongTerm(supabase: ServiceClient, userId: string, conversationId: string): Promise<LongTerm> {
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [notes, chats] = await Promise.all([
    supabase.from("ora_notes").select("id, body, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(50),
    supabase.from("ora_conversations").select("id, title, state, updated_at").eq("user_id", userId).neq("id", conversationId).gte("updated_at", since).order("updated_at", { ascending: false }).limit(20),
  ]);
  if (notes.error) console.error("ask-ora: notes unavailable", notes.error.code);
  if (chats.error) console.error("ask-ora: earlier chats unavailable", chats.error.code);
  return sanitiseLongTerm(notes.data || [], chats.data || []);
}

/** Saves or deletes a note, only when the client's own message asked for it. */
async function noteTool(account: Account, conversationId: string, name: string, input: Row): Promise<ToolOutput> {
  const asked = name === "remember_note" ? /\b(remember|note|keep in mind|don'?t forget)\b/i.test(account.message) : /\b(forget|delete|remove|clear)\b/i.test(account.message);
  if (!asked) return { summary: "I only save or delete notes when you ask me to.", cards: [], data: { error: "not asked" } };
  if (name === "remember_note") {
    const body = String(input.note || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (body.length < 3) return { summary: "What would you like me to remember?", cards: [], data: { error: "empty" } };
    const duplicate = account.longTerm.notes.find((row) => row.body.toLowerCase() === body.toLowerCase());
    if (!duplicate) {
      const saved = await account.service.from("ora_notes").insert({ user_id: account.userId, body, conversation_id: conversationId }).select("id, body, created_at").single();
      if (saved.error) throw saved.error;
      account.longTerm = { ...account.longTerm, notes: [{ id: saved.data.id, body: saved.data.body, at: saved.data.created_at }, ...account.longTerm.notes] };
    }
    return { summary: `Got it — I'll remember “${body.replace(/[.!]+$/, "")}”, in this chat and future ones. Say “forget …” any time to remove it.`, cards: [], data: { saved: body } };
  }
  const query = String(input.note || "").trim();
  if (/^all$/i.test(query)) {
    const removed = await account.service.from("ora_notes").delete({ count: "exact" }).eq("user_id", account.userId);
    if (removed.error) throw removed.error;
    account.longTerm = { ...account.longTerm, notes: [] };
    return { summary: removed.count ? `Done — I've forgotten all ${removed.count === 1 ? "1 note" : `${removed.count} notes`}. Your earlier chats are still in your history.` : "You don't have any saved notes.", cards: [], data: { deleted: removed.count ?? 0 } };
  }
  const ranked = account.longTerm.notes.map((row) => ({ row, score: matchScore(query, row.body) })).filter((entry) => entry.score > 0).sort((x, y) => y.score - x.score);
  if (!ranked.length) {
    return { summary: account.longTerm.notes.length ? `I couldn't find a note about “${query.slice(0, 60)}”. Which one should I forget?` : "You don't have any saved notes.", cards: account.longTerm.notes.length ? [choicesCard("Your notes:", account.longTerm.notes.slice(0, 6).map((row) => ({ label: row.body.slice(0, 60), message: `Forget the note ${row.body}` })))] : [], data: { error: "not found" } };
  }
  if (ranked.length > 1 && ranked[1].score === ranked[0].score) {
    return { summary: "A few notes match — which one should I forget?", cards: [choicesCard("Which note?", ranked.slice(0, 6).map((entry) => ({ label: entry.row.body.slice(0, 60), message: `Forget the note ${entry.row.body}` })))], data: { error: "ambiguous" } };
  }
  const target = ranked[0].row;
  const removed = await account.service.from("ora_notes").delete().eq("id", target.id).eq("user_id", account.userId);
  if (removed.error) throw removed.error;
  account.longTerm = { ...account.longTerm, notes: account.longTerm.notes.filter((row) => row.id !== target.id) };
  return { summary: `Done — I've forgotten “${target.body.replace(/[.!]+$/, "")}”.`, cards: [], data: { deleted: 1 } };
}

/** The chat's memory with a confirmed or cancelled action's outcome filled in (undefined leaves it as it is). */
async function settledState(supabase: ServiceClient, conversationId: string, userId: string, actionId: string, status: "done" | "failed" | "cancelled", text = "") {
  const conversation = await ownConversation(supabase, conversationId, userId).catch(() => null);
  if (!conversation) return undefined;
  const memory = sanitiseMemory(conversation.state);
  const next = settleAnswer(memory, actionId, status, text);
  return next === memory ? undefined : next;
}

async function storeAssistant(supabase: ServiceClient, conversationId: string, userId: string, content: string, cards: Card[], source: "ai" | "rules", extra: { state?: OraMemory; title?: string } = {}) {
  let safeCards = cards.slice(0, 12);
  while (safeCards.length && JSON.stringify(safeCards).length > 60_000) safeCards = safeCards.slice(0, -1);
  const saved = await supabase.from("ora_messages").insert({ conversation_id: conversationId, user_id: userId, role: "assistant", content: content.slice(0, 8000), cards: safeCards, source })
    .select("id, role, content, cards, source, created_at").single();
  if (saved.error) throw saved.error;
  const update: Row = { updated_at: new Date().toISOString() };
  if (extra.state) {
    let state = extra.state;
    if (JSON.stringify(state).length > 12_000) state = { ...state, list: undefined, applicants: undefined };
    if (JSON.stringify(state).length > 12_000) state = { ...state, answers: state.answers?.slice(-4) };
    update.state = state;
  }
  if (extra.title) update.title = extra.title.slice(0, 160);
  await supabase.from("ora_conversations").update(update).eq("id", conversationId).eq("user_id", userId);
  return saved.data;
}

/** Regenerate / edit: drop the last exchange (and cancel what it left pending). */
async function removeLastExchange(supabase: ServiceClient, conversationId: string, userId: string) {
  const last = await supabase.from("ora_messages").select("id, created_at").eq("conversation_id", conversationId).eq("user_id", userId).eq("role", "user").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last.error) throw last.error;
  if (!last.data) return;
  await supabase.from("ora_actions").update({ status: "cancelled", decided_at: new Date().toISOString() })
    .eq("conversation_id", conversationId).eq("user_id", userId).eq("status", "pending").gte("created_at", last.data.created_at);
  const removed = await supabase.from("ora_messages").delete().eq("conversation_id", conversationId).eq("user_id", userId).gte("created_at", last.data.created_at);
  if (removed.error) throw removed.error;
}

function streamError(error: unknown) {
  if (error instanceof PublicError) return { code: error.code, message: error.message };
  return { code: "ora_failed", message: "Ora couldn't finish that answer. Try again in a moment." };
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<Body>(request);
    const action = String(body.action || "send");
    // Refuses missing / expired tokens (401) and admin view-as sessions (403).
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    let role: Role;
    try {
      role = await requireProfileRole(supabase, user, ["client", "freelancer", "admin"]) as Role;
    } catch {
      throw new PublicError("Ora is available to active client and freelancer accounts.", 403, "ora_clients_only");
    }
    // Admin Ora only opens after the authenticator code.
    if (role === "admin") requireMfaSession(request);
    const flag = await supabase.from("feature_flags").select("enabled").eq("flag_key", ORA_FLAG).maybeSingle();
    if (flag.error || !flag.data?.enabled) throw new PublicError("Ora is switched off right now.", 503, "ora_off");
    // Ora is part of Pro and Team (or the free trial). A locked client can still
    // delete chats and finish or cancel a confirmation already waiting for them.
    const entitlement = await aiEntitlement(supabase, user.id);

    const authorization = request.headers.get("authorization") || "";
    const asClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
    const ai: AiState = {
      apiKey,
      model: entitlement.ora_model,
      allowed: async () => {
        const recent = await supabase.from("ai_requests").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("feature", ORA_FEATURE).gte("created_at", dayAgo());
        return !recent.error && (recent.count ?? 0) < DAILY_AI_CALLS;
      },
      log: async (response) => {
        await supabase.from("ai_requests").insert({
          user_id: user.id, feature: ORA_FEATURE, model: response?.model || entitlement.ora_model,
          status: !response ? "failed" : response.stop_reason === "refusal" ? "refused" : "succeeded",
          input_tokens: response?.usage?.input_tokens ?? 0, output_tokens: response?.usage?.output_tokens ?? 0,
          cache_read_tokens: response?.usage?.cache_read_input_tokens ?? 0, cache_write_tokens: response?.usage?.cache_creation_input_tokens ?? 0,
        });
      },
    };

    if (action === "delete_conversation") {
      const conversation = await ownConversation(supabase, body.conversationId, user.id);
      const removed = await supabase.from("ora_conversations").delete().eq("id", conversation.id).eq("user_id", user.id);
      if (removed.error) throw removed.error;
      return jsonResponse(request, { deleted: true });
    }

    if (action === "clear_history") {
      // Everything Ora remembers goes too: the chats (their memory lives in each chat) and saved notes.
      const removed = await supabase.from("ora_conversations").delete({ count: "exact" }).eq("user_id", user.id);
      if (removed.error) throw removed.error;
      const notes = await supabase.from("ora_notes").delete().eq("user_id", user.id);
      if (notes.error) throw notes.error;
      return jsonResponse(request, { deleted: removed.count ?? 0 });
    }

    if (action === "cancel") {
      if (!isUuid(body.actionId)) throw new PublicError("Choose an action.", 400, "action_required");
      const cancelled = await supabase.from("ora_actions").update({ status: "cancelled", decided_at: new Date().toISOString() })
        .eq("id", body.actionId).eq("user_id", user.id).eq("status", "pending").select("id, conversation_id, summary").maybeSingle();
      if (cancelled.error) throw cancelled.error;
      if (!cancelled.data) throw new PublicError("This action is no longer waiting for you.", 409, "action_not_pending");
      const message = await storeAssistant(supabase, cancelled.data.conversation_id, user.id, "No problem — I've cancelled that. Nothing was changed.", [], "rules", { state: await settledState(supabase, cancelled.data.conversation_id, user.id, cancelled.data.id, "cancelled") });
      return jsonResponse(request, { status: "cancelled", actionId: cancelled.data.id, message });
    }

    if (action === "confirm") {
      if (!isUuid(body.actionId)) throw new PublicError("Choose an action.", 400, "action_required");
      const key = typeof body.idempotencyKey === "string" && /^[A-Za-z0-9:_-]{16,180}$/.test(body.idempotencyKey) ? body.idempotencyKey : "";
      if (!key) throw new PublicError("Send an idempotency key with the confirmation.", 400, "idempotency_key_required");
      const existing = await supabase.from("ora_actions").select("*").eq("id", body.actionId).eq("user_id", user.id).maybeSingle();
      if (existing.error) throw existing.error;
      if (!existing.data) throw new PublicError("This action could not be found.", 404, "action_missing");
      // A retry of the same confirmation gets the same answer, without running twice.
      if (["done", "failed"].includes(existing.data.status) && existing.data.result?.idempotencyKey === key) {
        return jsonResponse(request, { status: existing.data.status, actionId: existing.data.id, message: existing.data.result.message, cards: existing.data.result.cards || [], redirectUrl: existing.data.result.redirectUrl || null, replay: true });
      }
      const claimed = await supabase.rpc("claim_ora_action", { p_action_id: body.actionId, p_user_id: user.id });
      if (claimed.error) throw claimed.error;
      const row = claimed.data as Row | null;
      if (!row?.id) {
        const now = await supabase.from("ora_actions").select("status").eq("id", body.actionId).eq("user_id", user.id).maybeSingle();
        if (now.data?.status === "expired") throw new PublicError("This confirmation expired. Ask Ora again to prepare it.", 410, "action_expired");
        throw new PublicError("This action is no longer waiting for you.", 409, "action_not_pending");
      }
      const account = new Account(asClient, supabase, user.id, {}, "", authorization);
      account.role = role;
      let outcome: RunResult;
      let status: "done" | "failed" = "done";
      try {
        outcome = await RUN[row.kind](account, row.payload || {}, row.id);
      } catch (error) {
        status = "failed";
        const message = error instanceof PublicError ? error.message : "Something went wrong. Nothing was charged; try again in a moment.";
        if (!(error instanceof PublicError)) console.error("ask-ora: confirmed action failed", { kind: row.kind, error: String(error).slice(0, 200) });
        outcome = { summary: message, cards: [{ type: "notice", tone: "error", text: message }] };
      }
      const text = status === "done" ? outcome.summary : `I couldn't finish that: ${outcome.summary}`;
      const message = await storeAssistant(supabase, row.conversation_id, user.id, text, outcome.cards, "rules", { state: await settledState(supabase, row.conversation_id, user.id, row.id, status, text) });
      await supabase.from("ora_actions").update({ status, decided_at: new Date().toISOString(), result: { idempotencyKey: key, message, cards: outcome.cards, redirectUrl: outcome.redirectUrl || null } }).eq("id", row.id).eq("user_id", user.id);
      return jsonResponse(request, { status, actionId: row.id, message, cards: outcome.cards, redirectUrl: outcome.redirectUrl || null });
    }

    if (action === "send") {
      requireAi(entitlement, "Ask Ora and the other AI features");
      if (entitlement.ora_monthly_limit > 0 && entitlement.ora_used_this_month >= entitlement.ora_monthly_limit && entitlement.source !== "not_enforced") {
        throw new PublicError(`You've used this month's ${entitlement.ora_monthly_limit.toLocaleString("en-US")} Ora messages. They reset on the 1st; everything else keeps working by hand.`, 429, "ora_monthly_limit");
      }
      const text = String(body.message || "").replace(/[ \t]+\n/g, "\n").trim();
      if (text.length < 1) throw new PublicError("Ask Ora something first.", 400, "message_required");
      if (text.length > MAX_MESSAGE) throw new PublicError("Keep the message under 2,000 characters.", 400, "message_too_long");
      // What the client saw on the chip they pressed; the precise request is only used to answer.
      const display = typeof body.display === "string" ? body.display.replace(/\s+/g, " ").trim().slice(0, 200) : "";
      const shown = display || text;
      const sent = await supabase.from("ora_messages").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("role", "user").gte("created_at", dayAgo());
      if (!sent.error && (sent.count ?? 0) >= DAILY_MESSAGES) throw new PublicError("You've reached today's limit for Ora. Try again tomorrow.", 429, "ora_daily_limit");

      let conversation = body.conversationId ? await ownConversation(supabase, body.conversationId, user.id) : null;
      if (conversation && body.replaceLast === true) await removeLastExchange(supabase, conversation.id, user.id);
      if (!conversation) {
        const created = await supabase.from("ora_conversations").insert({ user_id: user.id, title: conversationTitle(shown) }).select("id, user_id, title, state").single();
        if (created.error) throw created.error;
        conversation = created.data;
      }
      const conversationId: string = conversation.id;
      const history = body.conversationId
        ? ((await supabase.from("ora_messages").select("role, content").eq("conversation_id", conversationId).eq("user_id", user.id).order("created_at", { ascending: false }).limit(HISTORY_TURNS)).data || []).reverse()
        : [];
      const userMessage = await supabase.from("ora_messages").insert({ conversation_id: conversationId, user_id: user.id, role: "user", content: shown.slice(0, 8000) }).select("id").single();
      if (userMessage.error) throw userMessage.error;
      const account = new Account(asClient, supabase, user.id, sanitiseContext(body.context), text, authorization, sanitiseMemory(conversation.state));
      account.role = role;
      if (role === "admin") {
        const context = await asClient.rpc("admin_current_context");
        account.permissions = new Set(Array.isArray(context.data?.permissions) ? context.data.permissions.map(String) : []);
      }
      const isNew = !history.length;
      account.longTerm = await loadLongTerm(supabase, user.id, conversationId);

      const answer = async (emit: Emit, signal: AbortSignal, live: boolean) => {
        emit("meta", { conversationId, title: conversation!.title });
        account.step = (label: string) => emit("step", { label });
        let reply = "";
        let cards: Card[] = [];
        let pendingAction: PendingAction | undefined;
        let source: "ai" | "rules" = "rules";
        let stopped = false;
        let streamed = false;
        if (apiKey && await ai.allowed()) {
          try {
            const result = await askClaude(account, conversationId, history as { role: string; content: string }[], ai, emit, signal);
            if (result) { reply = result.text; cards = result.cards; pendingAction = result.pendingAction; source = "ai"; stopped = Boolean(result.stopped); streamed = true; }
          } catch (error) {
            if (error instanceof Anthropic.APIError) console.error("ask-ora: Claude API error", { status: error.status, requestId: error.requestID });
            else console.error("ask-ora: Claude turn failed", String(error).slice(0, 200));
            await ai.log(null);
          }
        }
        if (source === "rules" && !signal.aborted && account.role !== "client") {
          // The rule-based answers know clients' tasks and contracts only.
          reply = "I can't look that up right now. Try again in a moment, or use the menu on the left.";
        } else if (source === "rules" && !signal.aborted) {
          // A pending action Claude already prepared stays valid; the rules answer the turn.
          // One lookup per part of the question ("…last month and what's due this week?").
          const plan = planIntent(text, account.memory, account.longTerm);
          const routed = plan[0];
          if (plan.length > 1) {
            const outputs: ToolOutput[] = [];
            for (const part of plan) if (part.kind === "tool") outputs.push(await executeTool(account, conversationId, part.call.tool, part.call.input, { ...ai, apiKey: undefined }));
            reply = outputs.map((output) => output.summary).join("\n\n");
            // The answers' own cards; the period chips of each would only crowd the reply.
            cards = outputs.flatMap((output) => output.cards.filter((card) => card.type !== "choices"));
          } else if (routed.kind === "reply") { reply = routed.reply; cards = routed.cards; }
          else {
            account.viaMemory = Boolean(routed.viaMemory);
            const output = await executeTool(account, conversationId, routed.call.tool, routed.call.input, { ...ai, apiKey: undefined });
            reply = output.summary; cards = output.cards; pendingAction = output.pendingAction;
          }
        }
        if (!streamed) {
          const result = await streamText(reply, emit, signal, live);
          if (result.stopped) { stopped = true; reply = result.sent.trim(); }
        }
        if (stopped || signal.aborted) {
          // Stopped: keep the words that were shown, drop what was never seen.
          stopped = true;
          cards = [];
          if (pendingAction) {
            await supabase.from("ora_actions").update({ status: "cancelled", decided_at: new Date().toISOString() }).eq("id", pendingAction.id).eq("user_id", user.id).eq("status", "pending");
            pendingAction = undefined;
          }
          if (!reply) reply = "(Stopped.)";
        }
        // One row of suggestion chips per reply: the last tool's.
        const lastChoices = cards.map((card) => card.type).lastIndexOf("choices");
        cards = cards.filter((card, index) => card.type !== "choices" || index === lastChoices);
        if (cards.length) emit("cards", { cards });
        if (pendingAction) emit("pending", { pendingAction });
        // Name the chat after its first real exchange (a greeting first leaves it "New chat" until then).
        const title = (isNew || conversation!.title === "New chat") && account.firstTool ? titleFor(account.firstTool, account.firstInput, account.memory, shown) : isNew ? "New chat" : undefined;
        const message = await storeAssistant(supabase, conversationId, user.id, reply, cards, source, { state: account.memory, title });
        const done = { conversationId, title: title || conversation!.title, message, pendingAction: pendingAction || null, mode: apiKey ? "ai" : "rules", stopped };
        emit("done", done);
        return done;
      };

      if (body.stream !== true) {
        const done = await answer(() => {}, new AbortController().signal, false);
        return jsonResponse(request, done);
      }

      // Server-sent events. The client's Stop (or a closed tab) aborts the
      // stream; whatever was finished is stored.
      const encoder = new TextEncoder();
      const abort = new AbortController();
      request.signal?.addEventListener("abort", () => abort.abort());
      let closed = false;
      const streamBody = new ReadableStream<Uint8Array>({
        async start(controller) {
          const emit: Emit = (event, data) => {
            if (closed) return;
            try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { closed = true; abort.abort(); }
          };
          try {
            await answer(emit, abort.signal, true);
          } catch (error) {
            if (!(error instanceof PublicError)) console.error("ask-ora stream failed", String((error as Error)?.message || error).slice(0, 300));
            emit("error", streamError(error));
          } finally {
            closed = true;
            try { controller.close(); } catch { /* already closed by the client */ }
          }
        },
        cancel() { closed = true; abort.abort(); },
      });
      return new Response(streamBody, {
        status: 200,
        headers: {
          ...corsHeaders(request),
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    throw new PublicError("Unknown Ora action.", 400, "unknown_action");
  } catch (error) {
    if (userId && !(error instanceof PublicError)) console.error("ask-ora failed", String((error as Error)?.message || error).slice(0, 300));
    return publicFailure(request, error);
  }
});
