# GoWorkora

**Hire Better. Work Smarter.** · [www.goworkora.com](https://www.goworkora.com)

GoWorkora is a freelance marketplace built around one promise: you only pay
for work that matches what was agreed. Every engagement follows four steps.

1. **Plan.** The client posts a task (or describes it and lets AI draft it).
   Each milestone gets a price, a due date and a "done means" checklist that
   both sides agree before work starts.
2. **Track.** Work happens on a shared board inside the contract: tasks,
   messages, files, time and progress, updated live for both sides.
3. **Verify.** When the freelancer submits, Ora (the built-in AI assistant)
   compares the delivery with the agreed checklist and notes what to look at.
   The check is advisory; the client always makes the final call.
4. **Pay.** The client funds each milestone up front. Stripe holds the money
   until the client approves, then pays the freelancer in one step.

### Who uses it

| Role | What they do |
|---|---|
| **Client** (and company teammates: owner, admin, hiring manager, recruiter, billing) | Post tasks, compare proposals, run contracts, fund and approve milestones, get the Monday briefing |
| **Freelancer** | Find work, send proposals, deliver milestones, track earnings and payouts |
| **Administrator** | Review accounts and reports, handle support and disputes, watch payments and system health, switch features on and off |

### How GoWorkora earns

- A **10% platform fee** on each milestone payment when it is released.
- **Plans** for AI features: Free, Pro ($29/month), Team ($79/month, 5 seats)
  and Freelancer Pro ($19/month). New clients get a 14-day Pro trial.
- **GoSparks** credits for applying to tasks, and the **merchandise shop**
  at `/merchandise`.

All prices, charges and payouts are in **US dollars**.

## Built with

| Part | Technology | Where it runs |
|---|---|---|
| Website (every page and role) | Plain JavaScript modules, HTML and CSS, no framework | Static files on AWS S3 + CloudFront |
| Database and business rules | PostgreSQL: tables, row-level security, SQL functions | Supabase |
| Server functions (payments, AI, email, checkout) | TypeScript on Deno | Supabase Edge Functions |
| Payments | Stripe Checkout, Connect and webhooks | Stripe |
| AI assistant (Ora) | Claude API, called only from server functions | Anthropic |
| Mobile app | TypeScript, React Native (Expo) | iOS and Android |
| Tests and tooling | Node.js 22 test runner | Local and GitHub Actions |

## Project structure

```
public/goworkora/        The website: everything users see
  index.html, main.js    Entry point and start-up
  routing/               Which URL shows which page
  pages/                 Public pages: home, pricing, legal, merchandise, support
  features/              One folder per product area (jobs, contracts, payments,
                         messaging, talent, profile, client, freelancer, briefing,
                         assistant, admin-*, trust-admin, ambient, auth …)
  shared/                Building blocks used across pages (theme, plans,
                         view-swap, dialogs, site chrome …)
  styles/                CSS by feature and page
  assets/                Images, icons and merchandise artwork
  vendor/                Self-hosted third-party scripts (Supabase client)

supabase/
  migrations/            Every table, policy and SQL function, applied in order
  functions/             Edge Functions: Stripe (fund, release, refund, connect,
                         billing, webhook), AI (ask-ora, delivery check, contract
                         plan, scope check, hiring assistant, proposal review),
                         client briefing, notifications, merch-checkout
    _shared/             Code shared by the functions
  tests/                 SQL checks for security and data rules

github-pages-dist/       Release copy of public/goworkora (npm run static:sync)
mobile/                  React Native app with its own setup and README
tests/                   Node test suite for the website and functions
scripts/                 Dev server, static sync, config generation, demo data,
                         admin provisioning, site health
infra/aws/               CloudFormation for the S3 + CloudFront site and deploy role
docs/                    Product, security, legal and operations notes
.github/workflows/       Quality checks, AWS deploy, notification workers, health checks
```

`app/`, `src/`, `worker/`, `db/`, `examples/` and `types/` belong to the
original Next.js starter. The live site does not use them.

## Local development

You need Node.js 22.13 or newer.

```bash
npm install
npm run dev          # serves public/goworkora on a local port
npm run test:run     # full test suite
```

Browser-safe Supabase settings go in `.env.local`. Never put service-role,
Stripe, Anthropic, Resend, webhook or database secrets in frontend files: they
belong in Supabase Edge Function secrets.

## Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the local website |
| `npm run test:run` | Run the complete test suite |
| `npm run lint` | Lint the repository |
| `npm run typecheck` | TypeScript check |
| `npm run static:sync` | Copy `public/goworkora` into `github-pages-dist` |
| `npm run static:check` | Confirm the two copies match |
| `npm run config:generate` | Write the browser configuration for an environment |
| `npm run demo:seed` / `demo:verify` / `demo:cleanup:preview` | Manage demo data |
| `npm run auth:provision-admin` | Create an administrator with two-step sign-in |

## Releasing to production

Production runs on Supabase (database and functions) and AWS (website).

1. Review the change on the local preview and run `npm run test:run`.
2. Apply new migrations to the production database, then deploy any changed
   Edge Functions.
3. Run `npm run static:sync` and push to `main`. GitHub Actions lints,
   type-checks, builds and tests, then uploads the site to S3 and clears the
   CloudFront cache.

A push to `main` is a production release. Payments run in Stripe test mode
until live keys are set. See [docs/deployment-guide.md](docs/deployment-guide.md)
and [docs/production-readiness.md](docs/production-readiness.md) for secrets,
DNS and one-time setup.

## More documentation

- [Site structure](docs/site-structure.md)
- [Client workspace](docs/client-workspace.md) and [freelancer workspace](docs/freelancer-workspace.md)
- [Admin control center](docs/admin-control-center.md)
- [Security hardening](docs/security-hardening-round-2.md)
- [Legal pages](docs/legal-pages.md)
- [Monitoring](docs/monitoring.md)
- [Demo data guide](docs/demo-data-guide.md)
