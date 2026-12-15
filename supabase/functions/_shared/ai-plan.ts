// Contract planning with Claude: prompt, response schema and the server-side
// clean-up that turns Claude's draft into money and dates. Claude proposes
// shares and day offsets; this module computes every amount and date, so the
// plan always adds up exactly to the money left on the contract.
// No Deno or network APIs here, so the test suite can import it directly.

export const PLAN_MODEL = "claude-opus-5-5";

export type PlanContext = {
  jobTitle: string;
  jobDescription: string;
  category: string | null;
  experienceLevel: string | null;
  estimatedDuration: string | null;
  skills: string[];
  contractTitle: string;
  currency: string;
  remainingMinor: number;
  existingMilestones: string[];
  deadline: string | null;
  today: string;
};

export type DraftTask = { title: string; details: string; estimate_hours: number };
export type DraftMilestone = {
  title: string;
  description: string;
  share_percent: number;
  due_in_days: number;
  done_means: string[];
  tasks: DraftTask[];
};
export type DraftPlan = { summary: string; questions_for_client: string[]; milestones: DraftMilestone[] };

export type PlanMilestone = {
  title: string;
  description: string;
  amount_minor: number;
  due_at: string;
  done_means: string[];
  tasks: DraftTask[];
};
export type Plan = { summary: string; questions: string[]; milestones: PlanMilestone[] };

const stringArray = { type: "array", items: { type: "string" } };

export const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "questions_for_client", "milestones"],
  properties: {
    summary: { type: "string" },
    questions_for_client: stringArray,
    milestones: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "description", "share_percent", "due_in_days", "done_means", "tasks"],
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          share_percent: { type: "integer" },
          due_in_days: { type: "integer" },
          done_means: stringArray,
          tasks: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["title", "details", "estimate_hours"],
              properties: {
                title: { type: "string" },
                details: { type: "string" },
                estimate_hours: { type: "number" },
              },
            },
          },
        },
      },
    },
  },
};

export const PLAN_SYSTEM = `You plan freelance projects for GoWorkora, a marketplace where clients pay into escrow per milestone and release each payment only after approving the work.

You write the delivery plan for one contract: two to five milestones, each a meaningful, reviewable piece of the work that the client can approve on its own.

For each milestone:
- title: short and specific (under 80 characters).
- description: one or two sentences on what is delivered.
- share_percent: this milestone's share of the remaining budget. Shares add up to 100. Weight them by effort, and keep the first milestone modest so the client can build trust.
- due_in_days: days from today until it is due. Increase across milestones and finish before the contract deadline when there is one.
- done_means: three to six checks a non-technical client can verify by looking at the delivery, each one concrete and observable (a file, a page, a count, a behaviour). Avoid vague words like "high quality".
- tasks: three to eight to-dos (steps) the freelancer will work through, each with an hours estimate between 0.5 and 40.

summary: two or three plain sentences for the client on how the work is split and why.
questions_for_client: up to three questions whose answers would change the plan. Use an empty list when the brief is clear.

Write for a busy business owner: plain words, no jargon. Base everything on the brief; do not invent requirements it does not support.`;

export function planPrompt(context: PlanContext) {
  const budget = `${(context.remainingMinor / 100).toFixed(2)} ${context.currency}`;
  const lines = [
    `Today: ${context.today}`,
    `Contract: ${context.contractTitle}`,
    `Budget left to plan: ${budget}`,
    `Contract deadline: ${context.deadline || "none set"}`,
    context.estimatedDuration ? `Expected duration from the task post: ${context.estimatedDuration}` : "",
    context.category ? `Category: ${context.category}` : "",
    context.experienceLevel ? `Experience level: ${context.experienceLevel}` : "",
    context.skills.length ? `Skills: ${context.skills.join(", ")}` : "",
    context.existingMilestones.length
      ? `Milestones already on the contract (plan only the remaining work): ${context.existingMilestones.join("; ")}`
      : "",
  ].filter(Boolean);
  return `${lines.join("\n")}\n\n<job_post title="${context.jobTitle.replaceAll('"', "'")}">\n${context.jobDescription}\n</job_post>`;
}

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Turns Claude's draft into a plan with exact amounts and dates. */
export function normalisePlan(
  draft: DraftPlan,
  { remainingMinor, now, deadline }: { remainingMinor: number; now: Date; deadline: Date | null },
): Plan {
  const rows = (Array.isArray(draft?.milestones) ? draft.milestones : [])
    .filter((item) => clean(item?.title, 180))
    .slice(0, 8);
  if (!rows.length) throw new Error("The draft plan has no milestones");

  const shares = rows.map((item) => Math.max(1, Math.round(Number(item.share_percent) || 0)));
  const shareTotal = shares.reduce((sum, share) => sum + share, 0);
  const amounts = shares.map((share) => Math.floor(remainingMinor * share / shareTotal));
  // Whole cents left over by rounding go to the last milestone, so the plan adds up exactly.
  amounts[amounts.length - 1] += remainingMinor - amounts.reduce((sum, amount) => sum + amount, 0);
  if (amounts.some((amount) => amount <= 0)) throw new Error("The budget is too small to split into these milestones");

  const latest = deadline && deadline.getTime() > now.getTime() + DAY_MS ? deadline.getTime() : null;
  let previous = now.getTime();
  const milestones = rows.map((item, index) => {
    const days = Math.min(Math.max(Math.round(Number(item.due_in_days) || 0), 1), 365);
    let due = Math.max(now.getTime() + days * DAY_MS, previous + DAY_MS);
    if (latest) due = Math.min(due, latest);
    previous = due;
    return {
      title: clean(item.title, 180),
      description: clean(item.description, 4000),
      amount_minor: amounts[index],
      due_at: new Date(due).toISOString(),
      done_means: (Array.isArray(item.done_means) ? item.done_means : [])
        .map((check) => clean(check, 300)).filter((check) => check.length >= 3).slice(0, 6),
      tasks: (Array.isArray(item.tasks) ? item.tasks : [])
        .map((task) => ({
          title: clean(task?.title, 160),
          details: clean(task?.details, 2000),
          estimate_hours: Math.min(Math.max(Math.round((Number(task?.estimate_hours) || 1) * 4) / 4, 0.25), 1000),
        }))
        .filter((task) => task.title.length >= 2)
        .slice(0, 15),
    };
  });
  return {
    summary: clean(draft.summary, 1200),
    questions: (Array.isArray(draft.questions_for_client) ? draft.questions_for_client : [])
      .map((question) => clean(question, 300)).filter(Boolean).slice(0, 3),
    milestones,
  };
}

type BriefLike = { milestones?: { title?: string; share_percent?: number; due_in_days?: number; done_means?: string[] }[]; deliverables?: { item?: string; detail?: string }[] };

/**
 * The plan from a job written with "Hire with AI" (jobs.ai_brief): its
 * milestones and "done means" checks, scaled to the money left on the
 * contract. Used when AI is not configured; null if the brief has no plan.
 */
export function planFromBrief(brief: BriefLike | null | undefined, options: { remainingMinor: number; now: Date; deadline: Date | null; existing?: string[] }): Plan | null {
  const taken = new Set((options.existing || []).map((title) => title.trim().toLowerCase()));
  const steps = (Array.isArray(brief?.milestones) ? brief!.milestones : []).filter((step) => clean(step?.title, 180) && !taken.has(clean(step.title, 180).toLowerCase()));
  if (!steps.length) return null;
  const deliverables = (Array.isArray(brief?.deliverables) ? brief!.deliverables : []).map((item) => clean(item?.item, 160)).filter(Boolean);
  return normalisePlan({
    summary: "This plan comes from the milestones in your task post. Each milestone keeps the \"done means\" checks you agreed when you posted the task.",
    questions_for_client: [],
    milestones: steps.map((step) => ({
      title: String(step.title),
      description: deliverables.length ? `Part of: ${deliverables.join("; ")}`.slice(0, 1000) : "",
      share_percent: Number(step.share_percent) || 1,
      due_in_days: Number(step.due_in_days) || 7,
      done_means: (step.done_means || []).map(String),
      tasks: (step.done_means || []).slice(0, 4).map((check) => ({ title: String(check).slice(0, 160), details: "", estimate_hours: 2 })),
    })),
  }, options);
}
