// Seeds the goworkora-record stack with fictional marketplace data.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Generated files go to RECORDING_DIR (shared with rec.cjs), outside the repository.
const WORK = process.env.RECORDING_DIR || join(tmpdir(), "goworkora-recording");
mkdirSync(WORK, { recursive: true });
import { randomUUID } from "node:crypto";

const API = "http://127.0.0.1:58621";
// Local recording stack only: `supabase status -o json` -> SECRET_KEY.
const SERVICE = process.env.RECORDING_SERVICE_KEY ?? "";
const PASSWORD = "Rec0rding-Sample-2026!";
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };

const q = (v) => v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const arr = (a) => `array[${a.map(q).join(",")}]::text[]`;

async function createUser(email, role, full_name) {
  const res = await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: H, body: JSON.stringify({ email, password: PASSWORD, email_confirm: true, user_metadata: { role, full_name } }) });
  const body = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(body));
  return body.id;
}

const clients = [
  { key: "amara", name: "Amara Okafor", first: "Amara", last: "Okafor", email: "amara@lumenledger.example.com", cc: "US", tz: "America/New_York", city: "Brooklyn", title: "Head of Product", currency: "USD",
    company: { name: "Lumen Ledger", slug: "lumen-ledger", industry: "Financial technology", size: "11-50", website: "https://lumenledger.example.com", description: "Lumen Ledger builds billing and invoicing software for independent clinics and studios." }, cats: ["Development & IT", "Design & Creative", "Data Science"] },
  { key: "daniel", name: "Daniel Reyes", first: "Daniel", last: "Reyes", email: "daniel@fernhillcoffee.example.com", cc: "AU", tz: "Australia/Melbourne", city: "Melbourne", title: "Founder", currency: "AUD",
    company: { name: "Fernhill Coffee Co.", slug: "fernhill-coffee-co", industry: "Food & beverage", size: "2-10", website: "https://fernhillcoffee.example.com", description: "Specialty coffee roaster shipping single-origin subscriptions across Australia." }, cats: ["Development & IT", "Sales & Marketing", "Design & Creative"] },
  { key: "priya", name: "Priya Natarajan", first: "Priya", last: "Natarajan", email: "priya@tidewellhealth.example.com", cc: "AU", tz: "Australia/Sydney", city: "Sydney", title: "Operations Lead", currency: "AUD",
    company: { name: "Tidewell Health", slug: "tidewell-health", industry: "Healthcare", size: "51-200", website: "https://tidewellhealth.example.com", description: "A network of community physiotherapy and allied health clinics." }, cats: ["Writing & Translation", "Sales & Marketing", "Development & IT"] },
];

const freelancers = [
  { key: "maya", name: "Maya Chen", cc: "US", tz: "America/Los_Angeles", city: "Portland", title: "Senior React & Node.js Engineer", rate: 95, cur: "USD", level: "expert", years: 9, cat: "Development & IT", skills: ["react", "node-js", "javascript", "web-development"], spec: ["SaaS dashboards", "Payments", "Design systems"],
    bio: "I build fast, accessible web apps for product teams. Over nine years I have shipped billing portals, analytics dashboards and design systems for SaaS companies, usually as the engineer who turns a rough Figma file into a production-ready release. I write tests, document decisions and keep clients updated weekly.", rating: 4.9, done: 31, earned: 184000,
    portfolio: [["Clinic billing portal", "Rebuilt a subscription billing portal in React with server-rendered invoices and Stripe-ready payment flows."], ["Analytics design system", "A 60-component React library with dark mode, used across four internal products."]],
    work: [["Brightline Software", "Senior Frontend Engineer", "2019-03-01", "2023-06-01"]], edu: ["Oregon State University", "BSc", "Computer Science", 2011, 2015] },
  { key: "tomas", name: "Tomás Alvarez", cc: "ES", tz: "Europe/Madrid", city: "Valencia", title: "Python Data Engineer", rate: 78, cur: "USD", level: "expert", years: 7, cat: "Data Science", skills: ["python", "data-analysis", "web-development", "javascript"], spec: ["Data pipelines", "Reporting", "APIs"],
    bio: "Data engineer who helps small teams turn messy exports into reliable, automated reporting. I design pipelines in Python and SQL, schedule them, and deliver dashboards your team will actually open on Monday morning. Previously at a logistics startup, now independent.", rating: 4.8, done: 22, earned: 96500,
    portfolio: [["Weekly subscription KPI pipeline", "Automated churn, retention and revenue reporting for a 12,000-customer subscription business."]],
    work: [["Rutaviva Logistics", "Data Engineer", "2018-01-01", "2022-09-01"]], edu: ["Universitat Politècnica de València", "MSc", "Data Science", 2015, 2017] },
  { key: "leilani", name: "Leilani Kahale", cc: "US", tz: "Pacific/Honolulu", city: "Honolulu", title: "Product Designer, UX & UI", rate: 88, cur: "USD", level: "expert", years: 8, cat: "Design & Creative", skills: ["ui-ux-design", "figma", "graphic-design", "brand-strategy"], spec: ["Onboarding", "Fintech UX", "Prototyping"],
    bio: "Product designer focused on onboarding and activation. I run quick research, map the journey, and ship tested Figma prototypes with a clean handoff for engineers. My recent work for fintech and health products lifted activation by double digits.", rating: 5.0, done: 27, earned: 142300,
    portfolio: [["Fintech onboarding redesign", "Reduced sign-up drop-off by 23% with a progressive, mobile-first onboarding flow."], ["Telehealth booking app", "End-to-end UX and UI for a clinic booking experience used by 40 clinics."]],
    work: [["Kaimana Digital", "Lead Product Designer", "2018-05-01", "2023-02-01"]], edu: ["University of Hawaiʻi", "BFA", "Visual Communication", 2012, 2016] },
  { key: "oliver", name: "Oliver Bennett", cc: "NZ", tz: "Pacific/Auckland", city: "Wellington", title: "Brand Identity Designer", rate: 92, cur: "AUD", level: "expert", years: 11, cat: "Design & Creative", skills: ["graphic-design", "brand-strategy", "figma", "ui-ux-design"], spec: ["Brand identity", "Packaging", "Illustration"],
    bio: "Independent brand designer from Wellington. I help food, drink and hospitality brands find a distinctive voice, from strategy workshops through logo, packaging and launch assets. Calm process, clear milestones and print-ready files.", rating: 4.9, done: 40, earned: 210000,
    portfolio: [["Harbourside bakery rebrand", "Identity, packaging and signage for a three-store artisan bakery."]],
    work: [["Northcote Studio", "Senior Designer", "2013-02-01", "2020-12-01"]], edu: ["Massey University", "BDes", "Visual Communication Design", 2009, 2012] },
  { key: "mateo", name: "Mateo Rossi", cc: "IT", tz: "Europe/Rome", city: "Milan", title: "UX Engineer, React & Figma", rate: 120, cur: "AUD", level: "expert", years: 10, cat: "Design & Creative", skills: ["ui-ux-design", "react", "figma", "javascript"], spec: ["Prototyping", "Design systems", "Accessibility"],
    bio: "UX engineer who designs in Figma and ships in React. I bridge design and engineering for product teams that want polished interfaces without a long handoff, with a strong focus on accessibility and interaction detail.", rating: 4.8, done: 19, earned: 120400,
    portfolio: [["Accessible checkout", "WCAG 2.2 AA checkout redesign for an online retailer, shipped in React."]],
    work: [["Studio Vela", "UX Engineer", "2016-04-01", "2022-01-01"]], edu: ["Politecnico di Milano", "MSc", "Interaction Design", 2012, 2014] },
  { key: "sofia", name: "Sofia Marquez", cc: "AU", tz: "Australia/Brisbane", city: "Brisbane", title: "Growth Marketing Strategist", rate: 110, cur: "AUD", level: "expert", years: 9, cat: "Sales & Marketing", skills: ["digital-marketing", "seo", "social-media-marketing", "content-writing"], spec: ["Lifecycle email", "Paid social", "Analytics"],
    bio: "Growth marketer for direct-to-consumer and subscription brands. I plan and run lifecycle email, paid social and landing page experiments, then report clearly on what moved revenue. Comfortable with Klaviyo, Meta Ads and GA4.", rating: 4.9, done: 34, earned: 168000,
    portfolio: [["Subscription win-back flows", "Lifted reactivations 31% with a five-step win-back sequence for a coffee subscription."]],
    work: [["Tradewind Commerce", "Head of Growth", "2017-07-01", "2022-11-01"]], edu: ["University of Queensland", "BBus", "Marketing", 2010, 2013] },
  { key: "kwame", name: "Kwame Mensah", cc: "GH", tz: "Africa/Accra", city: "Accra", title: "SEO & Content Strategist", rate: 55, cur: "USD", level: "intermediate", years: 6, cat: "Sales & Marketing", skills: ["seo", "content-writing", "digital-marketing"], spec: ["Technical SEO", "Content plans", "B2B SaaS"],
    bio: "SEO strategist who pairs technical audits with content plans that rank. I have grown organic traffic for B2B SaaS and health companies by fixing site structure first, then publishing useful, well-researched articles.", rating: 4.7, done: 18, earned: 41200,
    portfolio: [["B2B SaaS organic growth", "Grew organic sign-ups 2.4x in nine months through a technical audit and topic clusters."]],
    work: [["Adinkra Media", "SEO Lead", "2019-01-01", "2023-04-01"]], edu: ["University of Ghana", "BA", "Communication Studies", 2014, 2018] },
  { key: "ingrid", name: "Ingrid Larsen", cc: "NO", tz: "Europe/Oslo", city: "Bergen", title: "Data Analyst & BI Consultant", rate: 90, cur: "USD", level: "expert", years: 8, cat: "Data Science", skills: ["data-analysis", "python", "project-management"], spec: ["Dashboards", "Forecasting", "SQL"],
    bio: "BI consultant who turns scattered spreadsheets into trustworthy dashboards. I model data in SQL, build reports in Looker Studio or Power BI, and train teams to answer their own questions with confidence.", rating: 4.9, done: 25, earned: 133000,
    portfolio: [["Clinic utilisation dashboard", "Live utilisation and wait-time reporting for a 14-clinic healthcare network."]],
    work: [["Fjordline Analytics", "Senior Analyst", "2016-08-01", "2021-12-01"]], edu: ["University of Bergen", "MSc", "Statistics", 2014, 2016] },
  { key: "rohan", name: "Rohan Mehta", cc: "IN", tz: "Asia/Kolkata", city: "Bengaluru", title: "Machine Learning Engineer", rate: 70, cur: "USD", level: "expert", years: 7, cat: "Data Science", skills: ["python", "data-analysis", "node-js"], spec: ["Fraud detection", "Forecasting", "MLOps"],
    bio: "ML engineer specialising in fraud detection and demand forecasting. I take models from notebook to monitored production service, with clear documentation and evaluation your stakeholders can follow.", rating: 4.8, done: 16, earned: 78000,
    portfolio: [["Card fraud scoring service", "Real-time fraud scoring API that cut chargebacks 18% for a payments startup."]],
    work: [["Kestrel Payments", "ML Engineer", "2018-06-01", "2023-03-01"]], edu: ["IIT Madras", "BTech", "Electrical Engineering", 2012, 2016] },
  { key: "hannah", name: "Hannah Whitfield", cc: "GB", tz: "Europe/London", city: "Bristol", title: "Health & B2B Technical Writer", rate: 65, cur: "USD", level: "expert", years: 10, cat: "Writing & Translation", skills: ["content-writing", "seo", "project-management"], spec: ["Help centres", "Patient education", "Product docs"],
    bio: "Technical writer who makes complex products and health topics easy to understand. I write help centres, onboarding guides and patient-facing articles in plain English, reviewed for accuracy and accessibility.", rating: 5.0, done: 29, earned: 97000,
    portfolio: [["Clinic help centre", "Forty plain-English articles that reduced support tickets by a third."]],
    work: [["Severn Health Publishing", "Senior Editor", "2014-09-01", "2020-06-01"]], edu: ["University of Bristol", "BA", "English Literature", 2010, 2013] },
  { key: "aiyana", name: "Aiyana Brooks", cc: "CA", tz: "America/Vancouver", city: "Vancouver", title: "Social Media & Community Manager", rate: 50, cur: "USD", level: "intermediate", years: 5, cat: "Sales & Marketing", skills: ["social-media-marketing", "content-writing", "digital-marketing"], spec: ["Instagram", "TikTok", "Community"],
    bio: "Social media manager for lifestyle and wellness brands. I plan content calendars, shoot simple short-form video, and grow engaged communities through consistent, on-brand posting and thoughtful replies.", rating: 4.8, done: 21, earned: 38500,
    portfolio: [["Wellness studio launch", "Built a 9k-follower Instagram community in six months for a new yoga studio."]],
    work: [["Cedar & Sage Collective", "Community Manager", "2019-05-01", "2022-08-01"]], edu: ["University of British Columbia", "BA", "Media Studies", 2015, 2019] },
];

function slugify(s) { return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

const ids = {};
for (const c of clients) ids[c.key] = await createUser(c.email, "client", c.name);
for (const f of freelancers) {
  const email = `${slugify(f.name).replace(/-/g, ".")}@mail.example.com`;
  ids[f.key] = await createUser(email, "freelancer", f.name);
}

const S = [];
S.push("begin;", "set local session_replication_role = replica;");
const now = "now()";
const ago = (d, h = 0) => `now() - interval '${d} days ${h} hours'`;

for (const c of clients) S.push(`insert into profiles (id, email, role, account_status, email_verified_at) values (${q(ids[c.key])}, ${q(c.email)}, 'client', 'active', ${ago(62)}); insert into client_profiles (user_id) values (${q(ids[c.key])});`);
for (const f of freelancers) S.push(`insert into profiles (id, email, role, account_status, email_verified_at) values (${q(ids[f.key])}, ${q(slugify(f.name).replace(/-/g, ".") + "@mail.example.com")}, 'freelancer', 'active', ${ago(400)}); insert into freelancer_profiles (user_id, profile_slug) values (${q(ids[f.key])}, ${q("freelancer-" + ids[f.key].replace(/-/g, ""))});`);
for (const c of clients) {
  const id = ids[c.key];
  const cid = randomUUID(); c.companyId = cid;
  S.push(`update profiles set full_name=${q(c.name)}, display_name=${q(c.name)}, first_name=${q(c.first)}, last_name=${q(c.last)}, headline=${q(c.title)}, organization=${q(c.company.name)}, location=${q(c.city)}, city=${q(c.city)}, country_code=${q(c.cc)}, timezone=${q(c.tz)}, terms_accepted_at=${ago(60)}, privacy_accepted_at=${ago(60)}, onboarding_confirmed_at=${ago(60)}, onboarding_completed=true, onboarding_step=7, account_status='active', profile_review_status='approved', profile_review_submitted_at=${ago(60)}, profile_reviewed_at=${ago(59)}, created_at=${ago(62)} where id=${q(id)};`);
  S.push(`insert into companies (id, owner_user_id, name, slug, website, description, industry, company_size, country_code, verification_status, created_at) values (${q(cid)}, ${q(id)}, ${q(c.company.name)}, ${q(c.company.slug)}, ${q(c.company.website)}, ${q(c.company.description)}, ${q(c.company.industry)}, ${q(c.company.size)}, ${q(c.cc)}, 'verified', ${ago(60)});`);
  S.push(`insert into company_members (company_id, user_id, role, status) values (${q(cid)}, ${q(id)}, 'owner', 'active') on conflict do nothing;`);
  S.push(`update client_profiles set company_id=${q(cid)}, job_title=${q(c.title)}, preferred_currency=${q(c.currency)}, billing_country=${q(c.cc)}, hiring_categories=${arr(c.cats)}, typical_project_size='5k-25k', preferred_engagement_type='flexible', hiring_urgency='within_month' where user_id=${q(id)};`);
}

for (const f of freelancers) {
  const id = ids[f.key];
  const [first, ...rest] = f.name.split(" ");
  f.slug = slugify(f.name);
  S.push(`update profiles set full_name=${q(f.name)}, display_name=${q(f.name)}, first_name=${q(first)}, last_name=${q(rest.join(" "))}, headline=${q(f.title)}, location=${q(f.city)}, city=${q(f.city)}, country_code=${q(f.cc)}, timezone=${q(f.tz)}, terms_accepted_at=${ago(90)}, privacy_accepted_at=${ago(90)}, onboarding_confirmed_at=${ago(90)}, onboarding_completed=true, onboarding_step=7, account_status='active', profile_review_status='approved', profile_review_submitted_at=${ago(90)}, profile_reviewed_at=${ago(89)}, review_average_rating=${f.rating}, review_count=${Math.round(f.done * 0.8)}, created_at=${ago(400)}, last_seen_at=${ago(0, 2)} where id=${q(id)};`);
  S.push(`update freelancer_profiles set professional_title=${q(f.title)}, bio=${q(f.bio)}, hourly_rate_minor=${f.rate * 100}, currency=${q(f.cur)}, experience_level=${q(f.level)}, availability_status='available', weekly_capacity_hours=30, minimum_project_minor=100000, country_code=${q(f.cc)}, timezone=${q(f.tz)}, profile_slug=${q(f.slug)}, verification_status='verified', average_rating=${f.rating}, completed_contracts_count=${f.done}, total_earned_minor=${f.earned * 100}, primary_category=${q(f.cat)}, years_experience=${f.years}, specialties=${arr(f.spec)}, certifications='' where user_id=${q(id)};`);
  f.skills.forEach((s, i) => S.push(`insert into freelancer_skills (freelancer_user_id, skill_id, proficiency_level, years_experience) select ${q(id)}, id, ${i < 2 ? "'expert'" : "'intermediate'"}, ${Math.max(2, f.years - i * 2)} from skills where slug=${q(s)};`));
  S.push(`insert into freelancer_languages (freelancer_user_id, language_code, language_name, proficiency_level) values (${q(id)}, 'en', 'English', ${["US", "GB", "AU", "NZ", "CA"].includes(f.cc) ? "'native'" : "'professional'"});`);
  f.portfolio.forEach(([t, d], i) => S.push(`insert into portfolio_items (freelancer_user_id, title, description, display_order, is_published) values (${q(id)}, ${q(t)}, ${q(d)}, ${i}, true);`));
  const [co, jt, sd, ed] = f.work[0];
  S.push(`insert into work_experience (freelancer_user_id, company_name, job_title, start_date, end_date, description) values (${q(id)}, ${q(co)}, ${q(jt)}, ${q(sd)}, ${q(ed)}, '');`);
  const [inst, qual, field, sy, ey] = f.edu;
  S.push(`insert into education (freelancer_user_id, institution, qualification, field_of_study, start_year, end_year) values (${q(id)}, ${q(inst)}, ${q(qual)}, ${q(field)}, ${sy}, ${ey});`);
  S.push(`insert into gospark_accounts (user_id, balance, lifetime_awarded, lifetime_purchased, lifetime_spent) values (${q(id)}, 40, 40, 0, 0) on conflict (user_id) do update set balance=40, lifetime_awarded=40, lifetime_spent=0;`);
  S.push(`insert into gospark_ledger (user_id, delta, balance_after, entry_type, description, idempotency_key, created_at) values (${q(id)}, 40, 40, 'welcome_grant', 'Welcome GoSparks', ${q("seed-welcome-" + id)}, ${ago(80)});`);
}

// Jobs
const jobs = [
  { key: "billing", client: "amara", title: "Customer billing portal rebuild in React", cat: "Development & IT", level: "expert", type: "fixed", min: 8000, max: 10000, cur: "USD", dur: "2–3 months", status: "filled", days: 40, skills: ["react", "node-js", "javascript"],
    desc: "We are rebuilding the billing portal our clinic customers use to view invoices, update payment details and download statements. You will work with our product lead and one backend engineer to ship a modern React front end on top of our existing Node.js API.\n\nScope: invoice list and detail views, payment method management, statement exports and an accessible design system foundation." },
  { key: "onboarding", client: "amara", title: "Senior product designer for onboarding redesign", cat: "Design & Creative", level: "expert", type: "fixed", min: 6000, max: 8500, cur: "USD", dur: "1–2 months", status: "published", days: 5, skills: ["ui-ux-design", "figma"],
    desc: "Our sign-up to first invoice journey takes too long and loses about a third of new clinics. We are looking for a senior product designer to audit the current flow, interview five customers and design a faster, friendlier onboarding experience in Figma.\n\nDeliverables: journey map, tested prototype, and a clean handoff for our React team." },
  { key: "fraud", client: "amara", title: "Fraud signals dashboard in Python", cat: "Data Science", level: "expert", type: "hourly", hmin: 70, hmax: 95, cur: "USD", dur: "1–3 months", status: "published", days: 3, skills: ["python", "data-analysis"],
    desc: "We want a lightweight dashboard that flags unusual payment patterns across our customer accounts. You will define the first set of fraud signals with us, build the pipeline in Python and present the results in a simple internal dashboard." },
  { key: "shopify", client: "daniel", title: "Storefront refresh for a specialty coffee roaster", cat: "Development & IT", level: "intermediate", type: "fixed", min: 4000, max: 6500, cur: "AUD", dur: "1 month", status: "published", days: 2, skills: ["web-development", "javascript"],
    desc: "Fernhill Coffee Co. is refreshing its online store ahead of the summer subscription season. We need a developer to rebuild the home, product and subscription pages from our new designs, improve mobile speed and keep the checkout running smoothly." },
  { key: "packaging", client: "daniel", title: "Packaging illustration for seasonal coffee blends", cat: "Design & Creative", level: "intermediate", type: "fixed", min: 1500, max: 2500, cur: "AUD", dur: "3–4 weeks", status: "published", days: 6, skills: ["graphic-design", "brand-strategy"],
    desc: "We release three seasonal blends each year and want a warm, hand-drawn illustration style for the bags and gift boxes. You will create three illustrations and adapt them to our existing label templates." },
  { key: "email", client: "daniel", title: "Lifecycle email flows for coffee subscribers", cat: "Sales & Marketing", level: "expert", type: "fixed", min: 2000, max: 3500, cur: "AUD", dur: "1 month", status: "published", days: 4, skills: ["digital-marketing", "content-writing"],
    desc: "Set up welcome, pause-save and win-back email flows in Klaviyo for our subscription customers. We have brand guidelines and a product photo library ready; we need strategy, copy and build." },
  { key: "analytics", client: "daniel", title: "Subscription analytics pipeline and weekly reporting", cat: "Data Science", level: "intermediate", type: "hourly", hmin: 80, hmax: 110, cur: "AUD", dur: "1–3 months", status: "published", days: 1, skills: ["python", "data-analysis"],
    desc: "Our subscription data lives in Shopify exports and a few spreadsheets. We would like a reliable pipeline that pulls orders and subscriptions each night and produces a short weekly report on new subscribers, churn and revenue by blend.\n\nIdeal for someone who enjoys making messy data trustworthy." },
  { key: "helpcentre", client: "priya", title: "Patient-friendly help centre articles", cat: "Writing & Translation", level: "expert", type: "fixed", min: 2500, max: 4000, cur: "AUD", dur: "1–2 months", status: "published", days: 3, skills: ["content-writing", "seo"],
    desc: "We need around 25 clear, warm help centre articles explaining bookings, referrals, rebates and what to expect at a first physiotherapy appointment. Our clinicians will review each article for accuracy." },
  { key: "booking", client: "priya", title: "React booking flow improvements for clinic app", cat: "Development & IT", level: "expert", type: "hourly", hmin: 100, hmax: 140, cur: "AUD", dur: "1–3 months", status: "published", days: 7, skills: ["react", "javascript", "ui-ux-design"],
    desc: "Our patients book appointments through a React web app. We want to reduce booking steps, add waitlist sign-up and make the flow fully accessible. You will work with our product designer and two in-house engineers." },
  { key: "social", client: "priya", title: "Paid social campaign for three new clinic openings", cat: "Sales & Marketing", level: "intermediate", type: "fixed", min: 3000, max: 5000, cur: "AUD", dur: "6 weeks", status: "published", days: 2, skills: ["social-media-marketing", "digital-marketing"],
    desc: "Tidewell Health is opening three clinics in early 2027. We need a paid social plan, creative briefs and campaign management on Meta and Instagram to fill first-month appointments." },
  { key: "pastbrand", client: "daniel", title: "Brand refresh for Fernhill Coffee Co.", cat: "Design & Creative", level: "expert", type: "fixed", min: 5000, max: 7000, cur: "AUD", dur: "2 months", status: "filled", days: 160, skills: ["brand-strategy", "graphic-design"], desc: "Refresh of our logo, colour palette and bag design for a growing specialty coffee brand." },
  { key: "pastdocs", client: "priya", title: "Clinic onboarding guide for new patients", cat: "Writing & Translation", level: "expert", type: "fixed", min: 1500, max: 2500, cur: "AUD", dur: "3 weeks", status: "filled", days: 120, skills: ["content-writing"], desc: "A plain-English guide for new patients covering referrals, rebates and first appointments." },
];
const clientByKey = Object.fromEntries(clients.map((c) => [c.key, c]));
for (const j of jobs) {
  j.id = randomUUID();
  const c = clientByKey[j.client];
  const slug = slugify(j.title);
  j.slug = slug;
  const budget = j.type === "hourly" ? `null, null, ${j.hmin * 100}, ${j.hmax * 100}` : `${j.min * 100}, ${j.max * 100}, null, null`;
  S.push(`insert into jobs (id, client_user_id, company_id, title, slug, description, category, experience_level, engagement_type, budget_min_minor, budget_max_minor, hourly_min_minor, hourly_max_minor, currency, estimated_duration, weekly_hours, location_type, visibility, status, published_at, application_deadline, created_at, updated_at, last_activity_at, application_credit_cost) values (${q(j.id)}, ${q(ids[j.client])}, ${q(c.companyId)}, ${q(j.title)}, ${q(slug)}, ${q(j.desc)}, ${q(j.cat)}, ${q(j.level)}, ${q(j.type)}, ${budget}, ${q(j.cur)}, ${q(j.dur)}, ${j.type === "hourly" ? 20 : "null"}, 'remote', 'public', ${q(j.status)}, ${ago(j.days)}, now() + interval '21 days', ${ago(j.days + 1)}, ${ago(j.days)}, ${ago(j.days)}, 4);`);
  j.skills.forEach((s) => S.push(`insert into job_skills (job_id, skill_id, required, importance) select ${q(j.id)}, id, true, 3 from skills where slug=${q(s)};`));
}
const J = Object.fromEntries(jobs.map((j) => [j.key, j]));

// Proposals
const proposals = [
  ["billing", "maya", "accepted", 9600, null, 42, "Hi Amara, I've rebuilt two billing portals in React for SaaS teams, including invoice views and payment method management. I'd start with a short technical plan, then ship in three milestones so you can review real screens every two weeks."],
  ["billing", "mateo", "rejected", 10000, null, 41, "Hello! I design and build accessible React interfaces and would love to help with your billing portal."],
  ["onboarding", "leilani", "submitted", 7200, null, 1, "Hi Amara,\n\nOnboarding is the part of the product I enjoy most. Last year I redesigned the sign-up flow for a fintech invoicing tool and cut drop-off by 23% in six weeks.\n\nMy plan for Lumen Ledger:\n1. Week 1: review your funnel data and interview five recent clinics.\n2. Weeks 2–3: journey map and two prototype directions in Figma.\n3. Weeks 4–5: usability test the stronger direction and refine.\n4. Week 6: clean handoff with specs for your React team.\n\nHappy to share the full case study on a quick call."],
  ["onboarding", "mateo", "submitted", 8400, null, 2, "Hi Amara, I'm a UX engineer, so I can design the new onboarding in Figma and also pair with your React team during implementation. I focus on accessible, low-friction forms and would start with a quick audit of where clinics drop off today."],
  ["onboarding", "oliver", "submitted", 6800, null, 3, "Hello Amara, while my background is brand-led, I have designed onboarding and first-run experiences for three subscription products. I'd bring a warm, confident visual tone to the flow alongside a clear, tested structure."],
  ["fraud", "rohan", "submitted", null, 85, 2, "Hi Amara, I built a real-time fraud scoring service for a payments startup that cut chargebacks by 18%. For Lumen Ledger I'd start with five interpretable signals and a simple dashboard, then iterate weekly with your team."],
  ["fraud", "ingrid", "submitted", null, 90, 1, "Hello! I build trustworthy dashboards and would pair the fraud signals with clear explanations your support team can act on."],
  ["shopify", "maya", "submitted", 5800, null, 1, "Hi Daniel, I'd love to help with the storefront refresh. I can rebuild your key pages from the new designs and improve mobile performance."],
  ["email", "sofia", "submitted", 3200, null, 3, "Hi Daniel, I recently built win-back flows for a coffee subscription that lifted reactivations 31%. Happy to share the results and approach."],
  ["helpcentre", "hannah", "submitted", 3600, null, 2, "Hi Priya, I've written over a hundred patient-facing articles and a full clinic help centre. I'd work with your clinicians to keep every article accurate and warm."],
  ["social", "aiyana", "submitted", 3800, null, 1, "Hi Priya, I'd plan a launch campaign per clinic with local creative and weekly reporting."],
  ["pastbrand", "oliver", "accepted", 6400, null, 150, "Hi Daniel, I'd love to help Fernhill refresh its brand."],
  ["pastdocs", "hannah", "accepted", 2200, null, 110, "Hi Priya, happy to write your new patient guide."],
];
const P = {};
for (const [jk, fk, status, budget, rate, days, cover] of proposals) {
  const id = randomUUID(); P[`${jk}:${fk}`] = id;
  const j = J[jk];
  S.push(`insert into proposals (id, job_id, freelancer_user_id, cover_letter, proposed_rate_minor, proposed_budget_minor, currency, estimated_duration, availability_date, status, submitted_at, updated_at, gosparks_spent) values (${q(id)}, ${q(j.id)}, ${q(ids[fk])}, ${q(cover)}, ${rate ? rate * 100 : "null"}, ${budget ? budget * 100 : "null"}, ${q(j.cur)}, ${q(j.dur)}, (now() + interval '5 days')::date, ${q(status)}, ${ago(days)}, ${ago(days)}, 4);`);
}

// Contracts
function contract(key, jobKey, fk, total, startedDays, status, completedDays) {
  const j = J[jobKey], id = randomUUID();
  S.push(`insert into contracts (id, job_id, proposal_id, client_user_id, freelancer_user_id, company_id, title, contract_type, currency, total_value_minor, platform_fee_rate_basis_points, status, started_at, completed_at, created_at, updated_at, deadline_at, funding_status) values (${q(id)}, ${q(j.id)}, ${q(P[`${jobKey}:${fk}`])}, ${q(ids[j.client])}, ${q(ids[fk])}, ${q(clientByKey[j.client].companyId)}, ${q(j.title.replace(" in React", ""))}, 'fixed', ${q(j.cur)}, ${total * 100}, 1000, ${q(status)}, ${ago(startedDays)}, ${completedDays ? ago(completedDays) : "null"}, ${ago(startedDays)}, ${ago(1)}, now() + interval '30 days', 'verified_funded');`);
  return id;
}
const billingContract = contract("billing", "billing", "maya", 9600, 38, "active");
const brandContract = contract("pastbrand", "pastbrand", "oliver", 6400, 148, "completed", 95);
const docsContract = contract("pastdocs", "pastdocs", "hannah", 2200, 108, "completed", 80);

const txns = [];
function milestone(contractId, seq, title, desc, amount, cur, status, fundedDays, submittedDays, releasedDays, client, free) {
  const id = randomUUID();
  S.push(`insert into milestones (id, contract_id, title, description, amount_minor, currency, due_at, sequence, status, funded_at, submitted_at, approved_at, released_at, created_at, updated_at, funding_source) values (${q(id)}, ${q(contractId)}, ${q(title)}, ${q(desc)}, ${amount * 100}, ${q(cur)}, now() + interval '${seq * 12 - 20} days', ${seq}, ${q(status)}, ${fundedDays != null ? ago(fundedDays) : "null"}, ${submittedDays != null ? ago(submittedDays) : "null"}, ${releasedDays != null ? ago(releasedDays) : "null"}, ${releasedDays != null ? ago(releasedDays) : "null"}, ${ago(38)}, ${ago(1)}, 'verified');`);
  if (fundedDays != null) txns.push([contractId, id, client, free, "funding", amount, cur, fundedDays]);
  if (releasedDays != null) txns.push([contractId, id, client, free, "release", amount, cur, releasedDays]);
  return id;
}
const A = ids.amara, M = ids.maya;
const m1 = milestone(billingContract, 1, "Discovery and technical plan", "Audit the current portal, agree on architecture and deliver a written technical plan with a delivery timeline.", 1800, "USD", "released", 37, 30, 28, A, M);
const m2 = milestone(billingContract, 2, "Invoice and statement views", "Invoice list, invoice detail, statement downloads and the shared design system foundation, deployed to staging.", 3600, "USD", "submitted", 27, 0.2, null, A, M);
const m3 = milestone(billingContract, 3, "Payment methods and QA", "Payment method management, end-to-end tests, accessibility review and production launch support.", 4200, "USD", "funded", 10, null, null, A, M);
milestone(brandContract, 1, "Brand strategy and logo", "Workshop, positioning and final logo suite.", 3200, "AUD", "released", 146, 125, 120, ids.daniel, ids.oliver);
milestone(brandContract, 2, "Packaging and launch assets", "Bag templates, gift box and launch social assets.", 3200, "AUD", "released", 118, 100, 95, ids.daniel, ids.oliver);
milestone(docsContract, 1, "New patient guide", "Complete guide reviewed by clinicians.", 2200, "AUD", "released", 107, 85, 80, ids.priya, ids.hannah);

for (const [cid, mid, payer, payee, type, amount, cur, days] of txns) {
  const fee = type === "release" ? amount * 10 : 0;
  S.push(`insert into payment_transactions (contract_id, milestone_id, payer_user_id, payee_user_id, transaction_type, provider, provider_reference, idempotency_key, amount_minor, platform_fee_minor, net_amount_minor, currency, status, processed_at, created_at, updated_at, requested_by_user_id, provider_status) values (${q(cid)}, ${q(mid)}, ${q(payer)}, ${q(payee)}, ${q(type)}, 'stripe', ${q((type === "funding" ? "pi_" : "tr_") + randomUUID().replace(/-/g, "").slice(0, 24))}, ${q(`seed-${type}-${mid}`)}, ${amount * 100}, ${fee}, ${amount * 100 - fee}, ${q(cur)}, 'succeeded', ${ago(days)}, ${ago(days)}, ${ago(days)}, ${q(payer)}, 'succeeded');`);
}
S.push(`insert into deliverables (milestone_id, submitted_by_user_id, message, version_number, created_at) values (${q(m2)}, ${q(M)}, 'Invoice list, invoice detail and statement downloads are live on staging. I also added keyboard navigation and a dark theme to the shared components. Walkthrough notes are attached in our conversation.', 1, ${ago(0, 5)});`);
S.push(`insert into deliverables (milestone_id, submitted_by_user_id, message, version_number, created_at) values (${q(m1)}, ${q(M)}, 'Technical plan, architecture diagram and delivery timeline shared for review.', 1, ${ago(30)});`);
const evs = [["contract_started", 38], ["milestone_funded", 37], ["milestone_submitted", 30], ["milestone_released", 28], ["milestone_funded", 27], ["milestone_funded", 10], ["milestone_submitted", 0.2]];
for (const [e, d] of evs) S.push(`insert into contract_events (contract_id, actor_user_id, event_type, created_at) values (${q(billingContract)}, ${q(e.includes("submitted") ? M : A)}, ${q(e)}, ${ago(Math.floor(d), Math.round((d % 1) * 24))});`);

// Reviews on completed contracts
function review(contractId, from, to, rating, title, body, days) {
  S.push(`insert into reviews (contract_id, reviewer_user_id, reviewee_user_id, rating, title, body, visibility, status, direction, submitted_at, editable_until, publish_at, published_at, created_at) values (${q(contractId)}, ${q(from)}, ${q(to)}, ${rating}, ${q(title)}, ${q(body)}, 'public', 'published', 'client_to_freelancer', ${ago(days)}, ${ago(days - 2)}, ${ago(days)}, ${ago(days)}, ${ago(days)});`);
}
review(brandContract, ids.daniel, ids.oliver, 5, "A brand our customers recognise instantly", "Oliver ran a thoughtful workshop, gave us three strong directions and delivered print-ready packaging ahead of schedule. Our new bags get compliments every week.", 90);
review(docsContract, ids.priya, ids.hannah, 5, "Clear, warm and accurate", "Hannah turned our scattered notes into a guide patients actually read. Our clinicians barely had to change a word, and front-desk calls dropped noticeably.", 78);

// Conversation: Amara <-> Maya on billing contract
const conv = randomUUID();
S.push(`insert into conversations (id, created_by_user_id, job_id, contract_id, proposal_id, subject, conversation_type, status, created_at, updated_at, last_message_at) values (${q(conv)}, ${q(A)}, ${q(J.billing.id)}, ${q(billingContract)}, ${q(P["billing:maya"])}, ${q("Customer billing portal rebuild")}, 'contract', 'active', ${ago(38)}, ${ago(0, 1)}, ${ago(0, 1)});`);
const msgs = [
  [A, 38, 0, "Welcome aboard, Maya! Excited to get the billing portal moving. I've shared the API docs and the Figma file in our project folder."],
  [M, 37, 22, "Thanks Amara, great to be working together. I'll review everything today and send the technical plan by Friday."],
  [M, 30, 3, "Technical plan is submitted on milestone one. Short version: React with server-rendered invoice pages, a shared component library and incremental rollout behind a feature flag."],
  [A, 28, 5, "Loved the plan, released milestone one. The feature-flag rollout is exactly what our support team hoped for."],
  [M, 0, 6, "Invoice and statement views are live on staging and submitted for review. I added keyboard navigation and a dark theme to the shared components while I was in there."],
  [M, 0, 5, "Here's a short walkthrough of what changed and how to test it."],
  [A, 0, 2, "This looks fantastic. The statement download is so much faster than before. Our finance lead is checking the PDF layout this afternoon."],
  [M, 0, 1, "Perfect. If anything needs tweaking I can turn it around tomorrow morning, then start on payment methods."],
];
const msgIds = [];
for (const [sender, d, h, body] of msgs) {
  const id = randomUUID(); msgIds.push(id);
  S.push(`insert into messages (id, conversation_id, sender_user_id, body, message_type, created_at) values (${q(id)}, ${q(conv)}, ${q(sender)}, ${q(body)}, 'text', ${ago(d, h)});`);
}
const attachPath = `${conv}/${M}/billing-portal-walkthrough.pdf`;
S.push(`insert into message_attachments (message_id, uploader_user_id, file_path, file_name, content_type, size_bytes, created_at) values (${q(msgIds[5])}, ${q(M)}, ${q(attachPath)}, 'billing-portal-walkthrough.pdf', 'application/pdf', 248311, ${ago(0, 5)});`);
S.push(`insert into conversation_members (conversation_id, user_id, member_role, last_read_at, joined_at) values (${q(conv)}, ${q(A)}, 'owner', ${ago(0, 2)}, ${ago(38)}), (${q(conv)}, ${q(M)}, 'member', ${ago(0, 1)}, ${ago(38)});`);

// Secondary conversations so the inbox looks lived-in
function sideConv(a, b, subject, jobKey, lines, d) {
  const id = randomUUID();
  S.push(`insert into conversations (id, created_by_user_id, job_id, subject, conversation_type, status, created_at, updated_at, last_message_at) values (${q(id)}, ${q(a)}, ${jobKey ? q(J[jobKey].id) : "null"}, ${q(subject)}, ${jobKey ? "'job'" : "'direct'"}, 'active', ${ago(d + 1)}, ${ago(d)}, ${ago(d)});`);
  lines.forEach(([s, body], i) => S.push(`insert into messages (conversation_id, sender_user_id, body, message_type, created_at) values (${q(id)}, ${q(s)}, ${q(body)}, 'text', ${ago(d, lines.length - i)});`));
  S.push(`insert into conversation_members (conversation_id, user_id, member_role, last_read_at, joined_at) values (${q(id)}, ${q(a)}, 'owner', ${ago(d)}, ${ago(d + 1)}), (${q(id)}, ${q(b)}, 'member', ${ago(d)}, ${ago(d + 1)});`);
}
sideConv(A, ids.leilani, "Senior product designer for onboarding redesign", "onboarding", [[A, "Hi Leilani, thanks for the detailed proposal. Could you share the fintech onboarding case study?"], [ids.leilani, "Of course! I'll send the full write-up along with the before and after funnel numbers."]], 1);
sideConv(A, ids.rohan, "Fraud signals dashboard in Python", "fraud", [[ids.rohan, "Hi Amara, happy to walk through how I'd choose the first five signals."], [A, "That would be great. Does Thursday work for a quick call?"]], 2);
sideConv(ids.daniel, M, "Storefront refresh for a specialty coffee roaster", "shopify", [[ids.daniel, "Hi Maya, loved your proposal. Have you worked with subscription checkouts before?"], [M, "Yes, two of my recent projects were subscription stores. Happy to share examples."]], 1);

// Notifications
const notes = [
  [A, "milestone_submitted", "Milestone submitted for review", "Maya Chen submitted “Invoice and statement views” on Customer billing portal rebuild.", `#contracts/${billingContract}`, 0.2, false],
  [A, "proposal_received", "New proposal from Leilani Kahale", "Senior product designer for onboarding redesign", `#jobs/${J.onboarding.slug}/proposals`, 4, true],
  [A, "message_received", "New message from Maya Chen", "Perfect. If anything needs tweaking I can turn it around tomorrow morning…", `#messages/${conv}`, 0.05, false],
  [M, "milestone_funded", "Milestone funded", "“Payment methods and QA” is funded and ready to start.", `#contracts/${billingContract}`, 10, true],
  [M, "message_received", "New message from Amara Okafor", "This looks fantastic. The statement download is so much faster…", `#messages/${conv}`, 0.1, false],
];
for (const [u, t, title, body, url, d, read] of notes) S.push(`insert into notifications (user_id, notification_type, title, body, action_url, read_at, created_at) values (${q(u)}, ${q(t)}, ${q(title)}, ${q(body)}, ${q(url)}, ${read ? ago(d) : "null"}, ${ago(Math.floor(d), Math.round((d % 1) * 24))});`);

S.push(`update auth.users set encrypted_password = extensions.crypt(${q(PASSWORD)}, extensions.gen_salt('bf'));`);
S.push("update feature_flags set enabled=true where flag_key='stripe_live_payments'; update platform_settings set value='false' where key='payments.test_mode'; update platform_settings set value='true' where key='payments.live_mode_enabled';");
S.push("commit;");
writeFileSync(join(WORK, "seed.sql"), S.join("\n"));
execFileSync("sh", ["-c", `docker exec -i supabase_db_goworkora-record psql -U postgres -v ON_ERROR_STOP=1 -q < ${join(WORK, "seed.sql")}`], { stdio: "inherit" });

// Attachment file in storage
const pdf = execFileSync("sh", ["-c", "printf '%%PDF-1.4\\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\\ntrailer<</Root 1 0 R>>\\n%%%%EOF\\n'"]);
const up = await fetch(`${API}/storage/v1/object/message-attachments/${attachPath}`, { method: "POST", headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/pdf" }, body: pdf });
console.log("upload", up.status, await up.text());

const out = { password: PASSWORD, ids, billingContract, conversation: conv, jobs: Object.fromEntries(jobs.map((j) => [j.key, { id: j.id, slug: j.slug }])), proposals: P,
  emails: Object.fromEntries([...clients.map((c) => [c.key, c.email]), ...freelancers.map((f) => [f.key, `${slugify(f.name).replace(/-/g, ".")}@mail.example.com`])]),
  slugs: Object.fromEntries(freelancers.map((f) => [f.key, f.slug])) };
writeFileSync(join(WORK, "seed-out.json"), JSON.stringify(out, null, 2));
console.log("seeded", Object.keys(ids).length, "users");
