# GoWorkora design route inventory

Reviewed: 23 October 2026

The canonical router declares **110 route templates**: **35 public** and **75 protected**. A parameter such as `:jobId` is one template for many data-backed pages.

This inventory maps every route template to its title and page family. Shared layouts and styles for each family were reviewed, with runtime visual checks on representative public, freelancer, and marketplace pages. Routes listed below were directly opened; other role-gated routes and data-dependent detail states were reviewed in their renderer and stylesheet. Admin/client identities and real record IDs were not available to render every state.

## Visual review coverage

- Directly opened: `/`, `/find-work`, `/about`, `/app/freelancer`, `/app/profile`, `/app/settings`, `/app/proposals`, `/app/invitations`, `/app/contracts`, `/app/notifications`, `/app/work-diary`.
- Responsive viewport checked at 390 px on `/app/freelancer` and `/app/settings`.
- Shared component families reviewed in source: public information, authentication, jobs marketplace, talent directory/profile, account pages, client and freelancer workspaces, contracts, messaging, payments, and admin/trust screens.
- Repairs: scoped the site footer so it no longer styles marketplace card footers; restored readable job-card metadata; corrected the compact freelancer brand mark on mobile; fixed dark-button label contrast across freelancer account pages; aligned workspace checkbox/radio accents with the workspace gold.

## Route inventory

### Public information (23)

| Route | Page | Access |
| --- | --- | --- |
| `/` | GoWorkora — Hire Better. Work Smarter. | Public |
| `/homepage-preview` | Kinetic Ember Homepage Preview \| GoWorkora | Public |
| `/how-it-works` | How GoWorkora Works | Public |
| `/how-it-works/clients` | How It Works for Clients \| GoWorkora | Public |
| `/how-it-works/freelancers` | How It Works for Freelancers \| GoWorkora | Public |
| `/pricing` | Pricing \| GoWorkora | Public |
| `/managed-services` | Managed Services \| GoWorkora | Public |
| `/categories` | Categories \| GoWorkora | Public |
| `/categories/:categorySlug` | Category \| GoWorkora | Public |
| `/industries` | Industries \| GoWorkora | Public |
| `/industries/:industrySlug` | Industry \| GoWorkora | Public |
| `/about` | About GoWorkora | Public |
| `/contact` | Contact GoWorkora | Public |
| `/careers` | Careers \| GoWorkora | Public |
| `/blog` | GoWorkora Blog | Public |
| `/blog/:articleSlug` | Article \| GoWorkora | Public |
| `/help` | Help Centre \| GoWorkora | Public |
| `/help/:articleSlug` | Help Article \| GoWorkora | Public |
| `/trust-and-safety` | Trust and Safety \| GoWorkora | Public |
| `/terms` | Terms \| GoWorkora | Public |
| `/privacy` | Privacy \| GoWorkora | Public |
| `/cookies` | Cookie Policy \| GoWorkora | Public |
| `/accessibility` | Accessibility \| GoWorkora | Public |

### Marketplace and profiles (4)

| Route | Page | Access |
| --- | --- | --- |
| `/find-talent` | Find Talent \| GoWorkora | Public |
| `/find-talent/:profileSlug` | Freelancer Profile \| GoWorkora | Public |
| `/find-work` | Find Work \| GoWorkora | Public |
| `/jobs/:jobSlug` | Job Details \| GoWorkora | Public |

### Authentication (8)

| Route | Page | Access |
| --- | --- | --- |
| `/login` | Log In \| GoWorkora | Public |
| `/signup` | Sign Up \| GoWorkora | Public |
| `/signup/client` | Client Sign Up \| GoWorkora | Public |
| `/signup/freelancer` | Freelancer Sign Up \| GoWorkora | Public |
| `/verify-email` | Verify Email \| GoWorkora | Public |
| `/forgot-password` | Account Access \| GoWorkora | Public |
| `/reset-password` | Reset Password \| GoWorkora | Public |
| `/auth/callback` | Authentication Callback \| GoWorkora | Public |

### Client workspace (9)

| Route | Page | Access |
| --- | --- | --- |
| `/app/client` | Client Dashboard \| GoWorkora | client |
| `/app/company` | Company Profile \| GoWorkora | client |
| `/app/company/members` | Company Members \| GoWorkora | client |
| `/app/jobs/new` | Post a Job \| GoWorkora | client |
| `/app/jobs/:jobId/edit` | Edit Job \| GoWorkora | client |
| `/app/jobs/:jobId/preview` | Preview Job \| GoWorkora | client |
| `/app/jobs/:jobId/proposals` | Job Proposals \| GoWorkora | client |
| `/app/jobs/:jobId/applications` | Job Applications \| GoWorkora | client |
| `/app/saved-talent` | Saved Talent \| GoWorkora | client |

### Freelancer workspace (4)

| Route | Page | Access |
| --- | --- | --- |
| `/app/freelancer` | Freelancer Dashboard \| GoWorkora | freelancer |
| `/app/saved-jobs` | Saved Jobs \| GoWorkora | freelancer |
| `/app/gosparks` | GoSpark Application Credits \| GoWorkora | freelancer |
| `/app/work-diary` | Work Diary \| GoWorkora | freelancer |

### Shared account workspace (31)

| Route | Page | Access |
| --- | --- | --- |
| `/app` | Dashboard \| GoWorkora | client, freelancer, admin |
| `/app/onboarding` | Account Onboarding \| GoWorkora | client, freelancer |
| `/app/profile` | Profile \| GoWorkora | client, freelancer, admin |
| `/app/profile/edit` | Edit Profile \| GoWorkora | client, freelancer |
| `/app/settings` | Settings \| GoWorkora | client, freelancer, admin |
| `/app/settings/account` | Account Settings \| GoWorkora | client, freelancer, admin |
| `/app/settings/security` | Security Settings \| GoWorkora | client, freelancer, admin |
| `/app/settings/notifications` | Notification Settings \| GoWorkora | client, freelancer, admin |
| `/app/settings/privacy` | Privacy Settings \| GoWorkora | client, freelancer, admin |
| `/app/settings/billing` | Billing Settings \| GoWorkora | client, freelancer, admin |
| `/app/jobs` | Jobs \| GoWorkora | client, freelancer, admin |
| `/app/jobs/:jobId` | Job Workspace \| GoWorkora | client, freelancer, admin |
| `/app/proposals` | Proposals \| GoWorkora | client, freelancer, admin |
| `/app/proposals/:proposalId` | Proposal Details \| GoWorkora | client, freelancer, admin |
| `/app/invitations` | Invitations \| GoWorkora | client, freelancer, admin |
| `/app/contracts` | Contracts \| GoWorkora | client, freelancer, admin |
| `/app/contracts/:contractId` | Contract Workspace \| GoWorkora | client, freelancer, admin |
| `/app/reviews` | Reviews \| GoWorkora | client, freelancer, admin |
| `/app/disputes` | Disputes \| GoWorkora | client, freelancer, admin |
| `/app/disputes/:disputeId` | Dispute Details \| GoWorkora | client, freelancer, admin |
| `/app/messages` | Messages \| GoWorkora | client, freelancer, admin |
| `/app/messages/:conversationId` | Conversation \| GoWorkora | client, freelancer, admin |
| `/app/notifications` | Notifications \| GoWorkora | client, freelancer, admin |
| `/app/payments` | Payments \| GoWorkora | client, admin |
| `/app/earnings` | Earnings \| GoWorkora | freelancer, admin |
| `/app/reports` | Reports \| GoWorkora | client, freelancer |
| `/app/reports/transactions` | Transactions \| GoWorkora | client, freelancer |
| `/app/reports/invoices` | Receipts and Statements \| GoWorkora | client, freelancer |
| `/app/support` | Account Support \| GoWorkora | client, freelancer, admin |
| `/app/restricted` | Restricted Account \| GoWorkora | client, freelancer, admin |
| `/app/access-denied` | Access Denied \| GoWorkora | client, freelancer, admin |

### Administrator workspace (31)

| Route | Page | Access |
| --- | --- | --- |
| `/app/admin` | Administration \| GoWorkora | admin |
| `/app/admin/overview` | Administrator Overview \| GoWorkora | admin |
| `/app/admin/security` | Administrator Security \| GoWorkora | admin |
| `/app/admin/search` | Administrator Search \| GoWorkora | admin |
| `/app/admin/users` | User Administration \| GoWorkora | admin |
| `/app/admin/users/:userId` | Administrator User Detail \| GoWorkora | admin |
| `/app/admin/clients` | Client Administration \| GoWorkora | admin |
| `/app/admin/freelancers` | Freelancer Administration \| GoWorkora | admin |
| `/app/admin/companies` | Company Administration \| GoWorkora | admin |
| `/app/admin/jobs` | Job Administration \| GoWorkora | admin |
| `/app/admin/proposals` | Proposal Administration \| GoWorkora | admin |
| `/app/admin/invitations` | Invitation Administration \| GoWorkora | admin |
| `/app/admin/contracts` | Contract Administration \| GoWorkora | admin |
| `/app/admin/milestones` | Milestone Administration \| GoWorkora | admin |
| `/app/admin/deliverables` | Deliverable Administration \| GoWorkora | admin |
| `/app/admin/work-diaries` | Work Diary Administration \| GoWorkora | admin |
| `/app/admin/messages` | Message Report Administration \| GoWorkora | admin |
| `/app/admin/payments` | Payment Administration \| GoWorkora | admin |
| `/app/admin/transactions` | Transaction Administration \| GoWorkora | admin |
| `/app/admin/invoices` | Invoice Administration \| GoWorkora | admin |
| `/app/admin/credits` | Credit Administration \| GoWorkora | admin |
| `/app/admin/disputes` | Dispute Administration \| GoWorkora | admin |
| `/app/admin/disputes/:disputeId` | Administrator Dispute Detail \| GoWorkora | admin |
| `/app/admin/reports` | Safety Report Administration \| GoWorkora | admin |
| `/app/admin/support` | Support Administration \| GoWorkora | admin |
| `/app/admin/content` | Content Administration \| GoWorkora | admin |
| `/app/admin/settings` | Platform Administration \| GoWorkora | admin |
| `/app/admin/feature-flags` | Feature Flag Administration \| GoWorkora | admin |
| `/app/admin/audit` | Administrator Audit History \| GoWorkora | admin |
| `/app/admin/system` | System Health \| GoWorkora | admin |
| `/app/admin/admin-team` | Administrator Team \| GoWorkora | admin |

## Route source

The live route definitions remain canonical in [site-routes.js](../public/goworkora/routing/site-routes.js). Regenerate this dated inventory when routes change.
