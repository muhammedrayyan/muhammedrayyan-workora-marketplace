// The full job post behind "Hire with AI": what is delivered, what the work
// involves, who fits, what the client provides, what is not included, a
// milestone plan with a "done means" checklist for each milestone, and why
// the budget and timeline are what they are.
//
// buildBrief() is the rule-based version (no AI key needed): it recognises the
// kind of project from the client's words, reads quantities ("30 products",
// "5 pages"), location ("based in Australia", "on site") and budget, and fills
// a project template. Claude writes the same sections when a key is set;
// either way composeDescription() turns the sections into the posted text and
// briefStrength() scores how complete the post is.
// No Deno or network APIs here, so the test suite can import it directly.

export type Level = "entry" | "intermediate" | "expert";
export type Engagement = "fixed" | "hourly";
export type Deliverable = { item: string; detail: string };
export type BriefMilestone = { title: string; share_percent: number; due_in_days: number; done_means: string[] };

export type Brief = {
  project_type: string;
  quantity: number | null;
  summary: string;
  deliverables: Deliverable[];
  responsibilities: string[];
  must_have: string[];
  nice_to_have: string[];
  client_provides: string[];
  out_of_scope: string[];
  milestones: BriefMilestone[];
  budget_reason: string;
  assumptions: string[];
  open_questions: string[];
  location_type: "remote" | "onsite" | "hybrid";
  allowed_countries: string[];
};

type Unit = { pattern: RegExp; one: string; many: string; fallback: number };
type ProjectType = {
  key: string;
  label: string;
  category: string;
  match: RegExp;
  engagement?: Engagement;
  unit?: Unit;
  deliverables: (n: number, units: string) => [string, string][];
  responsibilities: string[];
  must_have: string[];
  nice_to_have: string[];
  client_provides: string[];
  out_of_scope: string[];
  milestones: { title: string; share: number; done: string[] }[];
  budget: [number, number];
  per_unit?: [number, number];
  hourly: [number, number];
  days: number;
  days_per_unit?: number;
  screening: string[];
  ask: string[];
};

const u = (word: string, fallback: number, plural = `${word}s`): Unit => ({
  // "40 products", "5-page", "10 blog articles" (up to two words between).
  pattern: new RegExp(`\\b(\\d{1,4})\\s*(?:-\\s*|\\s)?(?:[a-z]+\\s+){0,2}?(?:${word}|${plural})\\b`, "gi"),
  one: word,
  many: plural,
  fallback,
});

// The kinds of work clients most often describe. Order matters: the first
// match wins, so specific types come before general ones.
export const PROJECT_TYPES: ProjectType[] = [
  {
    key: "online_store", label: "Online store", category: "Development & IT",
    match: /\b(shopify|woocommerce|online (store|shop)|e-?commerce|webshop|sell (my |our )?products online)\b/i,
    unit: u("product", 20),
    deliverables: (n, units) => [
      ["Store set up and live", "Theme installed and styled to your brand, on your own domain"],
      [`${n} ${units} added`, "Titles, prices, photos, variants and stock levels entered and checked"],
      ["Payments and shipping", "Card payments, shipping zones and rates, and tax settings configured"],
      ["Key pages", "Home, About, Contact, FAQ, shipping and returns policy pages"],
      ["Handover", "Admin access for you and a short guide to adding products and processing orders"],
    ],
    responsibilities: ["Set up the store and theme to match your brand", "Enter and check every product", "Configure payments, shipping and taxes and place test orders", "Make sure the store works well on phones", "Show you how to run the store day to day"],
    must_have: ["At least two live online stores you built (please share links)", "Hands-on experience with payments and shipping setup", "Clear written English and regular updates"],
    nice_to_have: ["Basic SEO for product pages", "Experience with email marketing apps"],
    client_provides: ["Logo, brand colours and any photos", "Product list with prices (a spreadsheet is fine)", "Access to the domain and the store account"],
    out_of_scope: ["Product photography", "Paid advertising", "Ongoing maintenance after launch (can be agreed separately)"],
    milestones: [
      { title: "Store setup and design", share: 35, done: ["Theme installed and styled to the brand", "Home and key pages laid out", "Preview link shared for review"] },
      { title: "Products, payments and shipping", share: 40, done: ["All products entered with photos and prices", "Payments, shipping and taxes configured", "Test orders completed without errors"] },
      { title: "Launch and handover", share: 25, done: ["Store live on the client's domain", "Works on phone and desktop", "Admin access and a short how-to guide handed over"] },
    ],
    budget: [800, 1800], per_unit: [8, 15], hourly: [30, 60], days: 14, days_per_unit: 0.15,
    screening: ["Share links to two online stores you built and what you did on each.", "Which payment and shipping setups have you configured before?"],
    ask: ["Do you already have a logo, brand colours and product photos?", "Which countries will you ship to?"],
  },
  {
    key: "web_app", label: "Web app", category: "Development & IT",
    match: /\b(web app|webapp|saas|portal|platform|booking system|crm|dashboard app|member(ship)? site|marketplace)\b/i,
    unit: u("screen", 8),
    deliverables: (n, units) => [
      ["Working web app", `About ${n} ${units} covering the main user flows`],
      ["User accounts", "Sign up, sign in, password reset and roles where needed"],
      ["Database and API", "Data model and secure server-side logic"],
      ["Deployment", "App deployed to hosting you own, with environment settings documented"],
      ["Source code and docs", "Code in your repository with a README on how to run and deploy it"],
    ],
    responsibilities: ["Confirm the user flows and data model with you before building", "Build the front end and back end", "Write tests for the important parts", "Deploy to your hosting and fix launch issues", "Hand over the code and explain how it works"],
    must_have: ["Two or more web apps you built that are live or demoable", "Solid experience with a modern framework and a database", "Writes clear, tested, maintainable code"],
    nice_to_have: ["UI design skills", "Experience with payments or third-party APIs"],
    client_provides: ["A description of the users and what they need to do", "Any designs, sketches or examples you like", "Hosting and domain accounts (or approval to set them up)"],
    out_of_scope: ["Native mobile apps", "Ongoing hosting costs", "Features not listed in the agreed scope"],
    milestones: [
      { title: "Plan and prototype", share: 20, done: ["User flows and data model agreed in writing", "Clickable prototype or wireframes shared", "Tech stack and hosting agreed"] },
      { title: "Core features", share: 45, done: ["Main user flows work end to end on a test link", "User accounts and roles work", "Automated tests cover the main flows"] },
      { title: "Launch and handover", share: 35, done: ["App deployed to the client's hosting", "Bugs from testing fixed", "Source code and README handed over"] },
    ],
    budget: [3000, 8000], per_unit: [150, 400], hourly: [45, 90], days: 35, days_per_unit: 2,
    screening: ["Share a web app you built: what it does, your role and the stack.", "How would you split this project into the first two weeks of work?"],
    ask: ["Who are the users and what are the three most important things they need to do?", "Do you have designs, or should the freelancer design the screens too?"],
  },
  {
    key: "mobile_app", label: "Mobile app", category: "Development & IT",
    match: /\b(mobile app|ios app|android app|iphone app|app for (ios|android|phones?)|react native|flutter)\b/i,
    unit: u("screen", 10),
    deliverables: (n, units) => [
      ["Mobile app", `About ${n} ${units} for iOS and Android`],
      ["Back end", "Accounts, data storage and any server logic the app needs"],
      ["Store release", "App submitted to the App Store and Google Play under your accounts"],
      ["Source code and docs", "Code in your repository with build and release instructions"],
    ],
    responsibilities: ["Agree screens and flows before building", "Build and test the app on real devices", "Prepare store listings and submit the app", "Fix review feedback from the app stores", "Hand over the code and accounts"],
    must_have: ["At least one app you built that is live in an app store", "Experience releasing to both the App Store and Google Play", "Tests on real devices, not only simulators"],
    nice_to_have: ["Push notifications and in-app purchases", "UI design skills"],
    client_provides: ["App idea and the main screens you need", "Apple and Google developer accounts", "Logo and brand colours"],
    out_of_scope: ["Store fees", "Marketing the app", "Features not listed in the agreed scope"],
    milestones: [
      { title: "Design and plan", share: 20, done: ["Screens and flows agreed", "Clickable prototype shared", "Tech stack agreed"] },
      { title: "Build the app", share: 50, done: ["All agreed screens work on a test build", "Accounts and data storage work", "Tested on at least one iPhone and one Android phone"] },
      { title: "Store release and handover", share: 30, done: ["App submitted to both stores", "Store feedback resolved", "Source code and release guide handed over"] },
    ],
    budget: [4000, 10000], per_unit: [200, 500], hourly: [45, 90], days: 45, days_per_unit: 2,
    screening: ["Share links to apps you built that are live in the stores.", "Native or cross-platform for this app, and why?"],
    ask: ["Which features matter most for the first version?", "Do you already have Apple and Google developer accounts?"],
  },
  {
    key: "website_fixes", label: "Website fixes", category: "Development & IT",
    match: /\b(fix|bug|broken|error|not working|speed up|slow (site|website)|migrate|update (my|our) (site|website)|maintenance)\b/i,
    unit: u("issue", 5),
    deliverables: (n, units) => [
      [`${n} ${units} fixed`, "Each issue reproduced, fixed and checked again"],
      ["Change log", "A short list of what was changed and why"],
      ["Backup first", "A backup taken before any change so nothing is lost"],
    ],
    responsibilities: ["Reproduce each issue and find the cause", "Fix it without breaking anything else", "Test on phone and desktop", "Explain each fix in plain words"],
    must_have: ["Experience fixing live sites built on the same platform", "Takes a backup before changing anything", "Explains changes in plain English"],
    nice_to_have: ["Speed and performance tuning", "Security hardening"],
    client_provides: ["Admin or hosting access", "A list of the issues with screenshots where possible"],
    out_of_scope: ["Redesigning the site", "New features beyond the listed fixes"],
    milestones: [
      { title: "Diagnose and fix", share: 70, done: ["Every listed issue fixed and re-tested", "Backup taken before changes", "Site works on phone and desktop"] },
      { title: "Report and handover", share: 30, done: ["Change log delivered", "Any remaining risks listed with next steps"] },
    ],
    budget: [150, 500], per_unit: [40, 90], hourly: [30, 70], days: 5, days_per_unit: 0.5,
    screening: ["What platform do you know best, and what is a tricky bug you fixed recently?", "How do you make sure a fix doesn't break something else?"],
    ask: ["Which platform is the site built on (for example WordPress, Shopify or custom code)?", "Can you list the issues, with a screenshot of each?"],
  },
  {
    key: "website", label: "Website", category: "Development & IT",
    match: /\b(website|web site|landing page|wordpress|webflow|wix|squarespace|homepage|web page|portfolio site)\b/i,
    unit: u("page", 5),
    deliverables: (n, units) => [
      [`${n}-page website`, `${n} ${units} designed and built to match your brand`],
      ["Mobile friendly", "Looks and works well on phones, tablets and desktops"],
      ["Contact and forms", "Contact form or booking link that delivers to your email"],
      ["Basic SEO", "Page titles, descriptions and a sitemap set up"],
      ["Handover", "Admin access and a short guide to editing text and images"],
    ],
    responsibilities: ["Agree the page structure and look before building", "Design and build each page", "Set up forms, analytics and basic SEO", "Test on phone and desktop", "Launch on your domain and show you how to edit it"],
    must_have: ["Three or more websites you built (please share links)", "Strong eye for clean, modern design", "Builds pages that load fast on phones"],
    nice_to_have: ["Copywriting help", "Experience with your preferred platform"],
    client_provides: ["Logo, brand colours and photos", "Text for each page, or notes for the freelancer to work from", "Access to the domain and hosting"],
    out_of_scope: ["Writing all the copy from scratch (unless agreed)", "Paid stock photos", "Ongoing maintenance after launch"],
    milestones: [
      { title: "Design", share: 30, done: ["Page structure agreed", "Home page design approved", "Style applied to all page templates"] },
      { title: "Build", share: 45, done: ["All pages built with the agreed content", "Forms deliver to the client's email", "Works on phone, tablet and desktop"] },
      { title: "Launch and handover", share: 25, done: ["Site live on the client's domain", "Basic SEO and analytics set up", "Admin access and editing guide handed over"] },
    ],
    budget: [600, 1500], per_unit: [80, 200], hourly: [30, 65], days: 14, days_per_unit: 1.5,
    screening: ["Share links to three websites you built and your role on each.", "Which platform would you use for this site, and why?"],
    ask: ["How many pages do you need, and do you have the text ready?", "Do you already have a domain and hosting?"],
  },
  {
    key: "logo_brand", label: "Logo and brand identity", category: "Design & Creative",
    match: /\b(logo|brand identity|branding|brand kit|brand guidelines|visual identity|rebrand)\b/i,
    unit: u("concept", 3),
    deliverables: (n, units) => [
      [`${n} logo ${units}`, "Distinct initial directions to choose from"],
      ["Final logo", "Full colour, black and white, and icon versions"],
      ["File pack", "Vector (SVG, PDF), PNG with transparent background, and source files"],
      ["Mini brand guide", "Colours, fonts and simple usage rules"],
    ],
    responsibilities: ["Learn about the business, audience and the style you like", "Present the initial concepts", "Refine the chosen concept over up to two rounds of changes", "Prepare the final files and the brand guide"],
    must_have: ["A portfolio with several logos for real businesses", "Delivers vector files and source files", "Original work only, no templates"],
    nice_to_have: ["Experience in your industry", "Packaging or signage design"],
    client_provides: ["Business name and a short description", "Examples of logos or styles you like and dislike", "Quick feedback on each round"],
    out_of_scope: ["Trademark registration", "Website or packaging design", "Unlimited rounds of changes"],
    milestones: [
      { title: "Initial concepts", share: 40, done: ["Agreed number of distinct concepts presented", "Each concept shown on a light and dark background"] },
      { title: "Final logo and brand pack", share: 60, done: ["Chosen concept refined (up to two rounds of changes)", "Final files in SVG, PDF and PNG plus source files", "Mini brand guide with colours and fonts"] },
    ],
    budget: [250, 800], per_unit: [40, 120], hourly: [25, 60], days: 10, days_per_unit: 1,
    screening: ["Share three logos you designed and the brief behind one of them.", "How do you start a new logo project?"],
    ask: ["What is the business name, and who are your customers?", "Are there colours or styles you want to avoid?"],
  },
  {
    key: "ui_design", label: "UI/UX design", category: "Design & Creative",
    match: /\b(ui|ux|user interface|user experience|app design|figma|wireframes?|prototype|redesign (the |our )?(app|screens|dashboard))\b/i,
    unit: u("screen", 8),
    deliverables: (n, units) => [
      [`${n} ${units} designed`, "High-fidelity designs for phone and desktop where needed"],
      ["Clickable prototype", "A prototype that shows the main user flows"],
      ["Design system", "Colours, type, spacing and reusable components"],
      ["Developer handover", "Organised Figma file with specs and exportable assets"],
    ],
    responsibilities: ["Review the current product and the user goals", "Sketch flows and wireframes before visual design", "Design the screens and build the prototype", "Run one round of feedback and changes", "Prepare the file for developers"],
    must_have: ["A portfolio with real product (app or web) designs", "Expert in Figma, including components and auto layout", "Designs with accessibility in mind"],
    nice_to_have: ["User research or usability testing", "Front-end development knowledge"],
    client_provides: ["Access to the current product or designs", "Who the users are and what they need", "Brand assets"],
    out_of_scope: ["Front-end development", "Copywriting beyond interface text"],
    milestones: [
      { title: "Flows and wireframes", share: 30, done: ["Main user flows mapped", "Wireframes for all agreed screens shared"] },
      { title: "Visual design and prototype", share: 50, done: ["All agreed screens designed", "Clickable prototype covers the main flows", "One round of feedback applied"] },
      { title: "Design system and handover", share: 20, done: ["Components and styles organised in the Figma file", "Assets ready to export for developers"] },
    ],
    budget: [800, 2500], per_unit: [60, 180], hourly: [35, 80], days: 18, days_per_unit: 1,
    screening: ["Share a product design case study: the problem, your process and the result.", "How do you hand designs over to developers?"],
    ask: ["Is this a new product or a redesign of an existing one?", "Which screens or flows matter most?"],
  },
  {
    key: "graphic_design", label: "Graphic design", category: "Design & Creative",
    match: /\b(poster|flyer|brochure|banner|signage|packaging|label|menu design|infographic|social (media )?graphics|presentation design|pitch deck design|business cards?)\b/i,
    unit: u("design", 3),
    deliverables: (n, units) => [
      [`${n} ${units}`, "Designed to your brief and brand"],
      ["Print and web files", "Print-ready PDF (with bleed) and web-ready PNG or JPG"],
      ["Source files", "Editable source files so you can update them later"],
    ],
    responsibilities: ["Confirm sizes, formats and where each piece will be used", "Design the first versions", "Apply up to two rounds of changes", "Prepare print-ready and web files"],
    must_have: ["A portfolio with similar print or digital designs", "Knows print requirements (bleed, CMYK, resolution)", "Delivers editable source files"],
    nice_to_have: ["Illustration skills", "Copywriting help"],
    client_provides: ["Text, logo and any photos", "Sizes and where the designs will be used", "Examples of styles you like"],
    out_of_scope: ["Printing costs", "Stock image licences (unless agreed)"],
    milestones: [
      { title: "First designs", share: 50, done: ["First versions of every design shared", "Sizes and formats match the brief"] },
      { title: "Final files", share: 50, done: ["Up to two rounds of changes applied", "Print-ready PDF and web files delivered", "Editable source files handed over"] },
    ],
    budget: [150, 500], per_unit: [40, 120], hourly: [25, 55], days: 7, days_per_unit: 1,
    screening: ["Share similar designs you made and what each was for.", "Which tools do you use, and do you deliver source files?"],
    ask: ["What sizes do you need, and will they be printed or used online?", "Is the text ready?"],
  },
  {
    key: "video_editing", label: "Video editing", category: "Design & Creative",
    match: /\b(video|youtube|reels?|tiktok|shorts|edit (my|our) footage|motion graphics|animation|explainer)\b/i,
    unit: u("video", 4),
    deliverables: (n, units) => [
      [`${n} edited ${units}`, "Cut, colour corrected, with music, captions and titles"],
      ["Formats", "Exported in the sizes you need (for example 16:9 and 9:16)"],
      ["Project files", "Editing project files on request"],
    ],
    responsibilities: ["Review the footage and agree the style", "Edit, add music, captions and graphics", "Apply up to two rounds of changes", "Export in every agreed format"],
    must_have: ["A reel or portfolio with similar edits", "Uses licensed music and fonts", "Meets deadlines reliably"],
    nice_to_have: ["Motion graphics", "Thumbnail design"],
    client_provides: ["Raw footage and any logos", "Examples of edits you like", "Music preferences"],
    out_of_scope: ["Filming", "Paid music licences (unless agreed)"],
    milestones: [
      { title: "First cuts", share: 50, done: ["First cut of every video shared", "Style matches the agreed examples"] },
      { title: "Final videos", share: 50, done: ["Up to two rounds of changes applied", "Exported in all agreed formats", "Captions checked for accuracy"] },
    ],
    budget: [200, 700], per_unit: [50, 150], hourly: [25, 60], days: 7, days_per_unit: 1,
    screening: ["Share two edits similar to what we need.", "What is your usual turnaround for a video like this?"],
    ask: ["How long is the raw footage, and how long should each finished video be?", "Where will the videos be posted?"],
  },
  {
    key: "content_writing", label: "Content writing", category: "Writing & Translation",
    match: /\b(blog|articles?|content writ|guest posts?|newsletter content|ebook|white ?paper|case stud(y|ies))\b/i,
    unit: u("article", 4),
    deliverables: (n, units) => [
      [`${n} ${units}`, "Original, researched and written for your audience"],
      ["SEO basics", "Target keyword, headings, meta title and description for each"],
      ["Ready to publish", "Delivered in Google Docs or Word, proofread"],
    ],
    responsibilities: ["Agree topics, audience and tone", "Research and write each piece", "Optimise for the agreed keywords", "Apply one round of changes"],
    must_have: ["Published writing samples on similar topics", "Excellent written English", "100% original writing, no copied or spun content"],
    nice_to_have: ["Knowledge of your industry", "Can source or suggest images"],
    client_provides: ["Topics or keywords", "Your audience and tone of voice", "Any facts, sources or product details to include"],
    out_of_scope: ["Publishing to your website (unless agreed)", "Paid stock images"],
    milestones: [
      { title: "First batch", share: 50, done: ["First half of the pieces delivered", "Tone and keywords match the brief"] },
      { title: "Remaining pieces", share: 50, done: ["All pieces delivered and proofread", "One round of changes applied", "Meta titles and descriptions included"] },
    ],
    budget: [150, 500], per_unit: [40, 120], hourly: [25, 55], days: 10, days_per_unit: 1.5,
    screening: ["Share two published pieces on similar topics.", "How do you research a topic you don't know well?"],
    ask: ["What topics or keywords should the pieces cover, and how long should each be?", "Who is the audience?"],
  },
  {
    key: "copywriting", label: "Copywriting", category: "Writing & Translation",
    match: /\b(copywriting|copy for|website copy|sales page|ad copy|product descriptions?|email sequence|tagline)\b/i,
    unit: u("page", 3),
    deliverables: (n, units) => [
      [`Copy for ${n} ${units}`, "Headlines, body copy and calls to action"],
      ["Two headline options", "For each page or piece, so you can choose"],
      ["Ready to use", "Delivered in an editable document, proofread"],
    ],
    responsibilities: ["Learn about the offer, audience and competitors", "Write the copy", "Apply up to two rounds of changes"],
    must_have: ["Copywriting samples that led to results", "Writes clearly for the target audience", "Original work"],
    nice_to_have: ["SEO knowledge", "Experience in your industry"],
    client_provides: ["Details about the product or service", "Who the customers are", "Brand voice notes or examples"],
    out_of_scope: ["Design and layout", "Publishing"],
    milestones: [
      { title: "First draft", share: 50, done: ["Draft copy for every agreed piece", "Headline options included"] },
      { title: "Final copy", share: 50, done: ["Up to two rounds of changes applied", "Proofread and ready to publish"] },
    ],
    budget: [200, 700], per_unit: [50, 150], hourly: [30, 70], days: 7, days_per_unit: 1,
    screening: ["Share copy you wrote and the result it achieved.", "What would you ask us before writing?"],
    ask: ["What is the product or offer, and who is it for?", "How many pages or pieces do you need?"],
  },
  {
    key: "translation", label: "Translation", category: "Writing & Translation",
    match: /\btranslat/i,
    unit: { pattern: /\b(\d{1,3}(?:,\d{3})+|\d{2,6})\s*words?\b/gi, one: "word", many: "words", fallback: 2000 },
    deliverables: (n) => [
      [`${n.toLocaleString("en-US")} words translated`, "Accurate, natural translation by a fluent speaker"],
      ["Proofread", "Checked for accuracy, grammar and consistent terms"],
      ["Same format", "Delivered in the same file format and layout"],
    ],
    responsibilities: ["Translate the documents", "Keep terminology consistent", "Proofread the final version", "Flag anything unclear in the source"],
    must_have: ["Native or fully fluent in the target language", "Translation samples or credentials", "Human translation (machine output must be fully reviewed)"],
    nice_to_have: ["Subject-matter knowledge", "Certified translation if required"],
    client_provides: ["Source files", "Glossary or preferred terms, if any"],
    out_of_scope: ["Desktop publishing beyond the original layout", "Certified or sworn translation (unless agreed)"],
    milestones: [{ title: "Translation delivered", share: 100, done: ["Every agreed document translated", "Proofread for accuracy and grammar", "Delivered in the original format"] }],
    budget: [100, 300], per_unit: [0.06, 0.12], hourly: [25, 50], days: 5, days_per_unit: 0.0005,
    screening: ["Which language pair is your strongest, and what similar documents have you translated?", "How do you check accuracy?"],
    ask: ["Which languages, and roughly how many words?", "What kind of documents are they?"],
  },
  {
    key: "seo", label: "SEO", category: "Sales & Marketing",
    match: /\b(seo|search engine|rank (on|higher)|google ranking|keywords? research)\b/i,
    deliverables: () => [
      ["SEO audit", "Technical, on-page and content issues, ranked by impact"],
      ["Keyword plan", "Target keywords for each important page"],
      ["On-page fixes", "Titles, descriptions, headings and internal links improved"],
      ["Report", "Before-and-after report with next steps"],
    ],
    responsibilities: ["Audit the site", "Research keywords and competitors", "Make or guide on-page improvements", "Set up tracking and report results"],
    must_have: ["Case studies with ranking or traffic results", "Uses white-hat methods only", "Clear reporting"],
    nice_to_have: ["Content writing", "Local SEO"],
    client_provides: ["Access to the website and Google Search Console", "Your main products, services and locations"],
    out_of_scope: ["Buying links", "Guaranteed rankings", "Paid ads"],
    milestones: [
      { title: "Audit and keyword plan", share: 40, done: ["Audit delivered with issues ranked by impact", "Keyword plan for the main pages"] },
      { title: "On-page improvements and report", share: 60, done: ["Agreed on-page changes made", "Tracking set up", "Report with results and next steps"] },
    ],
    budget: [400, 1200], hourly: [30, 75], days: 21,
    screening: ["Share an SEO result you achieved and how.", "What would you check first on our site?"],
    ask: ["What is the website address, and which pages matter most?", "Do you have Google Search Console set up?"],
  },
  {
    key: "paid_ads", label: "Paid ads", category: "Sales & Marketing",
    match: /\b(google ads|adwords|ppc|facebook ads|meta ads|instagram ads|tiktok ads|linkedin ads|paid (ads|advertising|campaigns?))\b/i,
    engagement: "hourly",
    deliverables: () => [
      ["Campaign setup", "Account structure, audiences, ads and budgets set up"],
      ["Tracking", "Conversion tracking tested end to end"],
      ["Weekly optimisation", "Bids, audiences and ads improved every week"],
      ["Monthly report", "Spend, results and next steps in plain words"],
    ],
    responsibilities: ["Set up or audit the ad account", "Write and test ads", "Manage budgets and optimise weekly", "Report results"],
    must_have: ["Managed similar ad budgets with proven results", "Sets up conversion tracking properly", "Transparent reporting"],
    nice_to_have: ["Landing page advice", "Creative design"],
    client_provides: ["Access to the ad account and website", "Monthly ad budget (paid to the ad platform directly)", "Product details and offers"],
    out_of_scope: ["The ad spend itself", "Landing page development"],
    milestones: [],
    budget: [500, 1500], hourly: [35, 80], days: 30,
    screening: ["Share a campaign you ran: budget, goal and result.", "How would you set up tracking for our goal?"],
    ask: ["What is your monthly ad budget and your main goal (sales, leads, sign-ups)?", "Which platforms do you want to use?"],
  },
  {
    key: "social_media", label: "Social media management", category: "Sales & Marketing",
    match: /\b(social media|instagram|facebook page|linkedin page|tiktok account|content calendar|community manag)\b/i,
    engagement: "hourly",
    unit: u("post", 12),
    deliverables: (n, units) => [
      [`${n} ${units} a month`, "Designed and written for your brand"],
      ["Content calendar", "Planned a month ahead for your approval"],
      ["Community", "Replies to comments and messages within one business day"],
      ["Monthly report", "Reach, engagement and what to do next"],
    ],
    responsibilities: ["Plan a monthly content calendar", "Create and schedule posts", "Engage with followers", "Report results each month"],
    must_have: ["Managed brand accounts with growth you can show", "Strong writing and design skills", "Reliable, on-schedule posting"],
    nice_to_have: ["Short video editing", "Paid social ads"],
    client_provides: ["Access to the accounts", "Brand assets and product photos", "Approval of the calendar"],
    out_of_scope: ["Paid ad spend", "Photo or video shoots"],
    milestones: [],
    budget: [400, 1200], per_unit: [15, 40], hourly: [20, 45], days: 30,
    screening: ["Share an account you manage and what changed after you started.", "How do you plan a month of content?"],
    ask: ["Which platforms, and how many posts a week?", "Do you have photos and brand assets?"],
  },
  {
    key: "data_analysis", label: "Data analysis", category: "Data Science",
    match: /\b(data analysis|analy[sz]e (our|my|the) data|dashboard|power bi|tableau|looker|excel model|spreadsheet|reporting|insights|sql)\b/i,
    deliverables: () => [
      ["Clean data", "Data cleaned and combined from the agreed sources"],
      ["Analysis or dashboard", "Answers the agreed questions with clear charts"],
      ["Summary", "Short written summary of the findings and recommendations"],
      ["Handover", "Queries, workbook or dashboard files you can reuse"],
    ],
    responsibilities: ["Agree the questions the analysis must answer", "Clean and model the data", "Build the analysis or dashboard", "Explain the results in plain words"],
    must_have: ["Analysis or dashboard samples", "Strong SQL or spreadsheet skills", "Explains findings clearly to non-experts"],
    nice_to_have: ["Python or R", "Experience in your industry"],
    client_provides: ["Access to the data", "The business questions you want answered"],
    out_of_scope: ["Collecting new data", "Ongoing reporting (can be agreed separately)"],
    milestones: [
      { title: "Data ready", share: 30, done: ["Data sources connected and cleaned", "Questions and metrics agreed"] },
      { title: "Analysis and handover", share: 70, done: ["Analysis or dashboard answers every agreed question", "Written summary delivered", "Files and queries handed over"] },
    ],
    budget: [500, 2000], hourly: [35, 80], days: 14,
    screening: ["Share a dashboard or analysis you built and the decision it supported.", "Which tools would you use here?"],
    ask: ["Where is the data today (spreadsheets, a database, an app)?", "What questions should the analysis answer?"],
  },
  {
    key: "bookkeeping", label: "Bookkeeping", category: "Finance & Accounting",
    match: /\b(bookkeep|(?:do|update|catch up on|tidy) (?:my|our) books|reconcil|xero|quickbooks|myob|accounts payable|invoic|bas|gst|vat return|payroll|tax return)\b/i,
    engagement: "hourly",
    deliverables: () => [
      ["Reconciled accounts", "Bank and card accounts reconciled for the agreed period"],
      ["Clean ledger", "Transactions categorised and duplicates fixed"],
      ["Reports", "Profit and loss, balance sheet and any agreed reports"],
      ["Issues list", "Anything needing your attention, with next steps"],
    ],
    responsibilities: ["Review the current books", "Categorise and reconcile transactions", "Prepare the agreed reports", "Flag problems early"],
    must_have: ["Hands-on experience with your accounting software", "Bookkeeping qualification or long track record", "Strict confidentiality"],
    nice_to_have: ["Tax filing experience in your country", "Payroll"],
    client_provides: ["Access to the accounting software and bank feeds", "Receipts and invoices"],
    out_of_scope: ["Signing tax returns (needs a registered agent unless agreed)", "Financial advice"],
    milestones: [],
    budget: [300, 900], hourly: [25, 55], days: 14,
    screening: ["Which accounting software do you use most, and for what kinds of businesses?", "How do you handle transactions you can't identify?"],
    ask: ["Which accounting software do you use, and which period needs doing?", "Roughly how many transactions a month?"],
  },
  {
    key: "virtual_assistant", label: "Virtual assistant", category: "Admin & Support",
    match: /\b(virtual assistant|va\b|admin (help|support|tasks)|inbox|calendar|scheduling|data entry|research tasks|executive assistant)\b/i,
    engagement: "hourly",
    deliverables: () => [
      ["Agreed tasks done", "Inbox, calendar, research or data entry as agreed"],
      ["Daily log", "A short log of what was done each day"],
      ["Weekly check-in", "A 15-minute call or message to plan the next week"],
    ],
    responsibilities: ["Handle the agreed admin tasks", "Keep a simple daily log", "Ask when something is unclear", "Keep information confidential"],
    must_have: ["Reliable and responsive during agreed hours", "Excellent written English", "Experience with Google Workspace or Microsoft 365"],
    nice_to_have: ["Experience in your industry", "Basic design or social media skills"],
    client_provides: ["Access to the tools needed", "A list of tasks and priorities"],
    out_of_scope: ["Tasks needing a licence or professional qualification"],
    milestones: [],
    budget: [300, 800], hourly: [10, 25], days: 30,
    screening: ["What admin tasks have you handled for other clients?", "Which hours and time zone can you work?"],
    ask: ["Which tasks, and how many hours a week?", "Which time zone should the assistant cover?"],
  },
  {
    key: "customer_support", label: "Customer support", category: "Admin & Support",
    match: /\b(customer support|customer service|help ?desk|live chat|support tickets?|answer (emails|calls))\b/i,
    engagement: "hourly",
    deliverables: () => [
      ["Replies within the agreed time", "Emails, chats or tickets answered politely and accurately"],
      ["Escalations", "Issues passed to you with a short summary"],
      ["Weekly summary", "Common questions and suggestions to reduce them"],
    ],
    responsibilities: ["Answer customers within the agreed response time", "Follow your policies and tone", "Escalate what needs your decision", "Suggest improvements to help articles"],
    must_have: ["Customer support experience", "Clear, friendly written English", "Available during the agreed hours"],
    nice_to_have: ["Experience with your help desk tool", "A second language"],
    client_provides: ["Access to the help desk tool", "Policies, FAQs and product details"],
    out_of_scope: ["Phone sales", "Refund decisions without approval"],
    milestones: [],
    budget: [300, 900], hourly: [10, 25], days: 30,
    screening: ["Tell us about a difficult customer you helped and how.", "Which help desk tools have you used?"],
    ask: ["Which channels (email, chat, phone) and which hours?", "Roughly how many messages a day?"],
  },
];

const GENERIC: Omit<ProjectType, "key" | "label" | "category" | "match"> = {
  deliverables: () => [
    ["The finished work", "Everything described in this post, delivered in agreed formats"],
    ["Progress updates", "A short update at each milestone"],
    ["Handover", "All files, access and notes handed over at the end"],
  ],
  responsibilities: ["Confirm the details before starting", "Do the work to the agreed standard", "Share progress at each milestone", "Hand over everything at the end"],
  must_have: ["Examples of similar work", "Clear communication and regular updates", "Meets agreed deadlines"],
  nice_to_have: ["Experience in our industry"],
  client_provides: ["Background information and any files needed", "Quick answers to questions"],
  out_of_scope: ["Work not listed in this post (can be added later as a change request)"],
  milestones: [
    { title: "First part delivered", share: 50, done: ["First half of the agreed work delivered", "Direction agreed before continuing"] },
    { title: "Final delivery", share: 50, done: ["All agreed work delivered", "One round of changes applied", "Files and access handed over"] },
  ],
  budget: [300, 1000], hourly: [25, 60], days: 14,
  screening: ["Share a similar project you completed and your part in it.", "How would you approach this work?"],
  ask: ["What does a great result look like for you?"],
};

// Features clients often mention in passing; each becomes a deliverable (and,
// where it matters, a requirement) for software and website projects.
const FEATURES: { match: RegExp; item: string; detail: string; must?: string }[] = [
  { match: /\b(online )?(booking|appointments?|reservations?|scheduling)\b/i, item: "Online booking", detail: "Customers book online and get an email confirmation; you manage bookings in one place", must: "Has set up online booking or scheduling before" },
  { match: /\b(take|accept|online) payments?\b|\bstripe\b|\bpaypal\b|\bcheckout\b/i, item: "Online payments", detail: "Secure card payments with receipts", must: "Has integrated online payments securely" },
  { match: /\b(log ?in|sign ?up|member(s|ship)?|user accounts?|client portal)\b/i, item: "User accounts", detail: "Sign up, sign in and password reset" },
  { match: /\b(multi[- ]?lingual|two languages|translations?|arabic|spanish|french) (version|site|website|app)?\b/i, item: "Multiple languages", detail: "Content available in each agreed language with a language switcher" },
  { match: /\bblog\b/i, item: "Blog", detail: "Blog section you can post to yourself" },
  { match: /\b(newsletter|email (list|signup|sign-up)|mailchimp|klaviyo)\b/i, item: "Email signup", detail: "Signup form connected to your email marketing tool" },
  { match: /\b(map|locations?|store locator)\b/i, item: "Map and locations", detail: "Map with your address or locations" },
  { match: /\b(gallery|portfolio)\b/i, item: "Gallery", detail: "Image gallery you can update yourself" },
  { match: /\b(live chat|chat ?bot|whatsapp)\b/i, item: "Chat", detail: "Chat or WhatsApp button connected to your account" },
  { match: /\b(analytics|tracking|google analytics)\b/i, item: "Analytics", detail: "Visitor and conversion tracking set up" },
  { match: /\b(integrat\w*|connect (to|with)|sync with|api)\b/i, item: "Integrations", detail: "Connected to the tools you named, tested end to end", must: "Has built integrations with third-party tools" },
];
const FEATURE_TYPES = new Set(["website", "web_app", "mobile_app", "online_store"]);

/** Extra deliverables for features the client mentioned. */
export function featuresFrom(text: string, typeKey: string) {
  if (!FEATURE_TYPES.has(typeKey)) return [];
  return FEATURES.filter((feature) => feature.match.test(text));
}

const LEVEL_FACTOR: Record<Level, number> = { entry: 0.7, intermediate: 1, expert: 1.6 };

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const round = (value: number, step: number) => Math.max(step, Math.round(value / step) * step);
const dollars = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;

export function detectProjectType(text: string): ProjectType | null {
  return PROJECT_TYPES.find((type) => type.match.test(text)) || null;
}

export function projectTypeByKey(key: string) {
  return PROJECT_TYPES.find((type) => type.key === key) || null;
}

/** "30 products" → 30 for a store; null when the client gave no number. */
export function parseQuantity(text: string, type: ProjectType | null): number | null {
  if (!type?.unit) return null;
  // The last number wins, so "actually we have 80 products" replaces an earlier 40.
  const match = [...text.matchAll(new RegExp(type.unit.pattern.source, "gi"))].at(-1);
  if (!match) return null;
  const value = Number(String(match[1]).replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 && value <= 100000 ? value : null;
}

// Common countries by name → ISO code (the job editor stores ISO codes).
const COUNTRIES: Record<string, string> = {
  "united states": "US", usa: "US", us: "US", america: "US", "united kingdom": "GB", uk: "GB", britain: "GB", england: "GB",
  australia: "AU", "new zealand": "NZ", canada: "CA", ireland: "IE", india: "IN", pakistan: "PK", bangladesh: "BD",
  philippines: "PH", indonesia: "ID", malaysia: "MY", singapore: "SG", "united arab emirates": "AE", uae: "AE", dubai: "AE",
  "saudi arabia": "SA", germany: "DE", france: "FR", spain: "ES", italy: "IT", netherlands: "NL", poland: "PL", portugal: "PT",
  sweden: "SE", "south africa": "ZA", nigeria: "NG", kenya: "KE", egypt: "EG", brazil: "BR", mexico: "MX", argentina: "AR",
  japan: "JP", "south korea": "KR", china: "CN", vietnam: "VN", ukraine: "UA",
};

/** Remote / on site / hybrid, and which countries freelancers must be in (only when the client says so). */
export function parseLocation(text: string): { location_type: Brief["location_type"]; allowed_countries: string[] } {
  const lower = ` ${text.toLowerCase()} `;
  const location_type = /\bhybrid\b/.test(lower) ? "hybrid" : /\b(on[- ]?site|in[- ]person|at our (office|shop|studio|clinic)|in our office|come to (our|the) office)\b/.test(lower) ? "onsite" : "remote";
  const found = new Set<string>();
  for (const [name, code] of Object.entries(COUNTRIES)) {
    const pattern = name.length <= 3 ? `(?:^|[^a-z])${name}(?:[- ]based| only)` : `\\b(?:based in|located in|living in|from|in|within)\\s+(?:the\\s+)?${name}\\b|\\b${name}(?:[- ]based| only)\\b`;
    if (new RegExp(pattern).test(lower)) found.add(code);
  }
  // A country only limits who can apply when the client asks for it or the work is on site.
  const restricts = location_type !== "remote" || /\b(based in|located in|living in|must be in|only|[a-z]+-based|from)\b/.test(lower);
  return { location_type, allowed_countries: restricts ? [...found].slice(0, 10) : [] };
}

const DAY = (days: number) => {
  if (days <= 6) return `${Math.max(1, Math.round(days))} day${Math.round(days) === 1 ? "" : "s"}`;
  if (days < 60) { const weeks = Math.max(1, Math.round(days / 7)); return `${weeks} week${weeks === 1 ? "" : "s"}`; }
  const months = Math.round(days / 30); return `${months} months`;
};

/** "3 weeks" → 21, "Ongoing" → null. */
export function durationDays(duration: string): number | null {
  const match = /(\d+)\s*(day|week|month)/i.exec(duration || "");
  if (!match) return /less than 1 week/i.test(duration || "") ? 5 : null;
  const count = Number(match[1]);
  return match[2].toLowerCase().startsWith("day") ? count : match[2].toLowerCase().startsWith("week") ? count * 7 : count * 30;
}

/** A fair market range for this scope, in US dollars. */
export function estimateBudget(type: ProjectType | null, quantity: number | null, level: Level, engagement: Engagement): [number, number] {
  const base = type || GENERIC;
  const factor = LEVEL_FACTOR[level];
  if (engagement === "hourly") {
    const [low, high] = base.hourly;
    return [round(low * factor, 5), round(high * factor, 5)];
  }
  let [low, high] = base.budget;
  if (type?.per_unit && type.unit && quantity) {
    const extra = Math.max(0, quantity - type.unit.fallback);
    low += extra * type.per_unit[0];
    high += extra * type.per_unit[1];
  }
  const step = high * factor >= 2000 ? 100 : 50;
  return [round(low * factor, step), round(high * factor, step)];
}

export function estimateDays(type: ProjectType | null, quantity: number | null) {
  const base = type || GENERIC;
  const extra = type?.unit && quantity ? Math.max(0, quantity - type.unit.fallback) * (type.days_per_unit || 0) : 0;
  return Math.min(180, Math.round(base.days + extra));
}

/** Spreads the milestone template over the timeline. Shares always add up to 100. */
export function planMilestones(type: ProjectType | null, totalDays: number) {
  const template = (type || GENERIC).milestones;
  if (!template.length) return [];
  let cumulative = 0;
  return template.map((step) => {
    cumulative += step.share;
    return { title: step.title, share_percent: step.share, due_in_days: Math.max(2, Math.round(totalDays * cumulative / 100)), done_means: [...step.done] };
  });
}

export function budgetReason({ type, quantity, level, engagement, min, max, estimated }: { type: ProjectType | null; quantity: number | null; level: Level; engagement: Engagement; min: number; max: number; estimated: boolean }) {
  const [low, high] = estimateBudget(type, quantity, level, engagement);
  const unit = engagement === "hourly" ? "/hr" : "";
  const scope = type?.unit && quantity ? ` for ${quantity.toLocaleString("en-US")} ${quantity === 1 ? type.unit.one : type.unit.many}` : "";
  const market = `${dollars(low)}–${dollars(high)}${unit}`;
  const label = type ? type.label.toLowerCase() : "work like this";
  if (estimated) return `Estimated from typical ${level}-level rates for ${label}${scope}: ${market}. Tell me your real budget and I will adjust the post.`;
  if (max < low * 0.7) return `Your ${engagement === "hourly" ? "rate" : "budget"} is below the usual range for ${label}${scope} (${market}). You may get fewer or less experienced applicants; consider a smaller scope or a higher budget.`;
  if (min > high * 1.2) return `Your ${engagement === "hourly" ? "rate" : "budget"} is above the usual range for ${label}${scope} (${market}), so it should attract very experienced freelancers.`;
  return `Your ${engagement === "hourly" ? "rate" : "budget"} is in line with the usual range for ${label}${scope} (${market}).`;
}

/** "for my candle business" → "candle business". */
export function businessFrom(text: string) {
  const match = /\bfor (?:my|our|a|an) ((?:[a-z0-9&'-]+ ){0,3}?(?:business|company|shop|store|brand|startup|clinic|restaurant|cafe|café|agency|practice|studio|salon|gym|school|charity|team|app|product|podcast|channel))\b/i.exec(text);
  return match ? match[1].toLowerCase() : "";
}

/** The rule-based brief for everything the client has said. */
export function buildBrief(text: string, { level, engagement, duration, category }: { level: Level; engagement: Engagement; duration: string; category: string }): Brief {
  const type = detectProjectType(text);
  const base = type || GENERIC;
  const quantity = parseQuantity(text, type);
  const n = quantity ?? type?.unit?.fallback ?? 1;
  const units = type?.unit ? (n === 1 ? type.unit.one : type.unit.many) : "";
  const business = businessFrom(text);
  const totalDays = durationDays(duration) ?? estimateDays(type, quantity);
  const location = parseLocation(text);
  const assumptions: string[] = [];
  if (type?.unit && quantity == null) assumptions.push(`I assumed ${n.toLocaleString("en-US")} ${units}; tell me the real number and I will update the scope and budget.`);
  if (!durationDays(duration) && engagement === "fixed") assumptions.push(`I estimated about ${DAY(totalDays)} for this scope.`);
  if (!type) assumptions.push("I used a general project outline; describe the deliverables and I will make it specific.");
  const what = type ? type.label.toLowerCase() : `${category || "freelance"} project`;
  const article = /^[aeiou]/i.test(what) ? "an" : "a";
  const summary = `We are looking for ${level === "expert" ? "an experienced" : level === "entry" ? "a capable" : "a skilled"} freelancer to deliver ${article} ${what}${business ? ` for our ${business}` : ""}${type?.unit ? ` (${n.toLocaleString("en-US")} ${units})` : ""}. ${engagement === "fixed" ? `The work is paid by milestone, each checked against a clear "done means" list, over about ${DAY(totalDays)}.` : "The work is paid hourly with a weekly check-in and a shared timesheet."}`;
  const features = featuresFrom(text, type?.key || "");
  const deliverables = base.deliverables(n, units).map(([item, detail]) => ({ item, detail }));
  // Mentioned features go before the handover, which always stays last.
  deliverables.splice(Math.max(1, deliverables.length - 1), 0, ...features.map((feature) => ({ item: feature.item, detail: feature.detail })));
  const mustHave = [...base.must_have, ...features.map((feature) => feature.must).filter((item): item is string => Boolean(item))].slice(0, 6);
  // A number the client already gave answers the "how many" question.
  const openQuestions = base.ask.filter((question) => quantity == null || !/^how many /i.test(question));
  if (type?.unit && quantity == null) openQuestions.unshift(`How many ${type.unit.many} do you need?`);
  return {
    project_type: type?.key || "general",
    quantity,
    summary,
    deliverables: deliverables.slice(0, 10),
    responsibilities: [...base.responsibilities],
    must_have: mustHave,
    nice_to_have: [...base.nice_to_have],
    client_provides: [...base.client_provides],
    out_of_scope: [...base.out_of_scope],
    milestones: engagement === "fixed" ? planMilestones(type, totalDays) : [],
    budget_reason: "",
    assumptions,
    open_questions: openQuestions.slice(0, 3),
    location_type: location.location_type,
    allowed_countries: location.allowed_countries,
  };
}

export function screeningFor(type: ProjectType | null) {
  return [...(type || GENERIC).screening];
}

const bullets = (items: string[]) => items.map((item) => `• ${item}`).join("\n");

/** The posted job text, built from the sections so it always matches what the client saw. */
export function composeDescription(draft: Brief & { engagement_type: Engagement; weekly_hours?: number | null; done_means: string[]; client_words?: string }) {
  const parts: string[] = [draft.summary];
  if (draft.client_words) parts.push(`Background\n${draft.client_words}`);
  if (draft.deliverables.length) parts.push(`What you'll deliver\n${draft.deliverables.map((item) => `• ${item.item}${item.detail ? `: ${item.detail}` : ""}`).join("\n")}`);
  if (draft.responsibilities.length) parts.push(`What the work involves\n${bullets(draft.responsibilities)}`);
  if (draft.must_have.length) parts.push(`Must have\n${bullets(draft.must_have)}`);
  if (draft.nice_to_have.length) parts.push(`Nice to have\n${bullets(draft.nice_to_have)}`);
  if (draft.client_provides.length) parts.push(`What we'll provide\n${bullets(draft.client_provides)}`);
  if (draft.out_of_scope.length) parts.push(`Not included\n${bullets(draft.out_of_scope)}`);
  if (draft.engagement_type === "fixed" && draft.milestones.length) {
    parts.push(`Milestones\n${draft.milestones.map((step, index) => `${index + 1}. ${step.title} (${step.share_percent}% · by day ${step.due_in_days})${step.done_means.length ? `\n   Done when: ${step.done_means.join("; ")}` : ""}`).join("\n")}`);
  } else if (draft.engagement_type === "hourly") {
    parts.push(`How we'll work\n• Hourly, ${draft.weekly_hours ? `about ${draft.weekly_hours} hours a week` : "hours agreed each week"}, tracked in the GoWorkora timesheet\n• A short weekly check-in to agree priorities`);
  }
  if (draft.done_means.length) parts.push(`Done means\n${bullets(draft.done_means)}`);
  parts.push("To apply\nTell us how you would approach this, share one or two similar projects, and answer the screening questions.");
  return parts.join("\n\n").slice(0, 8000);
}

export type Strength = { score: number; label: string; tips: string[] };

/** How complete the post is, with the most useful next improvements. */
export function briefStrength(draft: Brief & { title: string; budget_estimated: boolean; duration: string; engagement_type: Engagement; weekly_hours?: number | null; screening_questions: string[]; done_means: string[]; skills: string[] }): Strength {
  const checks: [boolean, number, string][] = [
    [draft.title.length >= 25 && !/^(freelance|general)\b/i.test(draft.title), 10, "Make the title more specific about the result you want."],
    [draft.summary.length >= 80, 8, "Add a short overview of the goal."],
    [draft.deliverables.length >= 3, 15, "List at least three concrete deliverables."],
    [draft.must_have.length >= 2, 10, "Add two or more must-have requirements."],
    [!draft.budget_estimated, 15, "Confirm your real budget; the current one is an estimate."],
    [Boolean(draft.duration), 8, "Say when you need it done."],
    [draft.engagement_type === "fixed" ? draft.milestones.length >= 2 : Boolean(draft.weekly_hours), 10, draft.engagement_type === "fixed" ? "Split the work into at least two milestones." : "Say roughly how many hours a week you need."],
    [draft.done_means.length >= 3, 10, "Add a clear \"done means\" checklist."],
    [draft.screening_questions.length >= 2, 6, "Add two screening questions."],
    [draft.client_provides.length >= 1, 4, "Say what you will provide (files, access, content)."],
    [draft.skills.length >= 2, 4, "Add the key skills needed."],
  ];
  const score = checks.reduce((sum, [ok, weight]) => sum + (ok ? weight : 0), 0);
  const tips = checks.filter(([ok]) => !ok).map(([, , tip]) => tip).slice(0, 4);
  return { score, label: score >= 85 ? "Strong" : score >= 65 ? "Good" : "Needs detail", tips };
}

const list = (value: unknown, max: number, length: number, minLength = 3) =>
  (Array.isArray(value) ? value : []).map((item) => clean(item, length)).filter((item) => item.length >= minLength).slice(0, max);

/** Keeps a brief (from Claude or an edit) within safe limits; anything missing comes from the fallback. */
export function normaliseBrief(raw: Record<string, unknown>, fallback: Brief, engagement: Engagement): Brief {
  const deliverables = (Array.isArray(raw.deliverables) ? raw.deliverables : [])
    .map((entry) => (entry && typeof entry === "object" ? entry as Record<string, unknown> : { item: entry } as Record<string, unknown>))
    .map((entry) => ({ item: clean(entry.item, 120), detail: clean(entry.detail, 240) }))
    .filter((entry) => entry.item.length >= 3).slice(0, 10);
  let milestones = (Array.isArray(raw.milestones) ? raw.milestones : [])
    .map((entry) => (entry && typeof entry === "object" ? entry as Record<string, unknown> : {}))
    .map((entry) => ({
      title: clean(entry.title, 120),
      share_percent: Math.max(1, Math.min(100, Math.round(Number(entry.share_percent) || 0))),
      due_in_days: Math.max(1, Math.min(365, Math.round(Number(entry.due_in_days) || 0))),
      done_means: list(entry.done_means, 6, 160),
    }))
    .filter((entry) => entry.title.length >= 3).slice(0, 8);
  if (milestones.length) {
    // Shares always add up to exactly 100; dates never go backwards.
    const total = milestones.reduce((sum, step) => sum + step.share_percent, 0);
    let used = 0;
    milestones = milestones.map((step, index) => {
      const share = index === milestones.length - 1 ? 100 - used : Math.max(1, Math.round(step.share_percent * 100 / total));
      used += share;
      return { ...step, share_percent: share };
    }).filter((step) => step.share_percent > 0);
    for (let index = 1; index < milestones.length; index += 1) {
      if (milestones[index].due_in_days < milestones[index - 1].due_in_days) milestones[index].due_in_days = milestones[index - 1].due_in_days;
    }
  }
  const pick = <T>(value: T[], other: T[], min = 1) => (value.length >= min ? value : other);
  const locationType = ["remote", "onsite", "hybrid"].includes(String(raw.location_type)) ? raw.location_type as Brief["location_type"] : fallback.location_type;
  const countries = [...new Set((Array.isArray(raw.allowed_countries) ? raw.allowed_countries : fallback.allowed_countries).map((code) => String(code).trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))].slice(0, 20);
  return {
    project_type: clean(raw.project_type, 40) || fallback.project_type,
    quantity: Number(raw.quantity) > 0 ? Math.round(Number(raw.quantity)) : fallback.quantity,
    summary: clean(raw.summary, 700).length >= 40 ? clean(raw.summary, 700) : fallback.summary,
    deliverables: pick(deliverables, fallback.deliverables),
    responsibilities: pick(list(raw.responsibilities, 10, 200), fallback.responsibilities),
    must_have: pick(list(raw.must_have, 8, 200), fallback.must_have),
    nice_to_have: Array.isArray(raw.nice_to_have) ? list(raw.nice_to_have, 6, 200) : fallback.nice_to_have,
    client_provides: pick(list(raw.client_provides, 8, 200), fallback.client_provides),
    out_of_scope: Array.isArray(raw.out_of_scope) ? list(raw.out_of_scope, 8, 200) : fallback.out_of_scope,
    milestones: engagement === "fixed" ? pick(milestones, fallback.milestones) : [],
    budget_reason: clean(raw.budget_reason, 400) || fallback.budget_reason,
    assumptions: Array.isArray(raw.assumptions) ? list(raw.assumptions, 4, 240) : fallback.assumptions,
    open_questions: Array.isArray(raw.open_questions) ? list(raw.open_questions, 3, 200) : fallback.open_questions,
    location_type: locationType,
    allowed_countries: locationType === "remote" && !Array.isArray(raw.allowed_countries) ? fallback.allowed_countries : countries,
  };
}
