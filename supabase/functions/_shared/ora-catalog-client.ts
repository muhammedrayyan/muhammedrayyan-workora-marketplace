// Ora's catalog entries for clients (see ora-catalog.ts).
// Every entry runs with the client's own session: row-level security and each
// function's own checks decide what they may see and do. Text values below
// come from the functions' own `in (...)` checks and the tables' CHECK
// constraints. Entries both roles may use are marked BOTH and live here when
// neither CORE nor the freelancer file has them. Left out on purpose: money
// moves (funding, releases, Sparks, Stripe), signed agreements and legal
// details (they carry tax ids), job drafting and ranking (Ora's own tools).
import { BOTH, bool, cents, CLIENT, type CatalogEntry, id, int, list, rpc, table, text, when, write } from "./ora-catalog-kit.ts";

const CATEGORIES = ["Admin & Support", "Data Science", "Design & Creative", "Development & IT", "Finance & Accounting", "Healthcare", "Sales & Marketing", "Writing & Translation"];

export const CLIENT_CATALOG: CatalogEntry[] = [
  // ---- Reading tables (row-level security limits rows to the client's own) ----
  table("client_profiles", CLIENT, "The client's own hiring profile: job title, company link, categories hired for, project size, urgency, billing country.", ["user_id", "company_id", "independent_client", "job_title", "hiring_categories", "typical_project_size", "preferred_engagement_type", "hiring_urgency", "billing_country", "preferred_currency"], [], "updated_at", "my profile hiring preferences company id"),
  table("companies", CLIENT, "Company details: name, website, industry, size, country, verification. Use the company id from client_profiles for the client's own.", ["id", "owner_user_id", "name", "slug", "website", "description", "industry", "company_size", "country_code", "verification_status", "created_at"], ["id", "verification_status"], "updated_at", "my company organisation business verified"),
  table("company_members", CLIENT, "Members of the client's company with role and status (user ids only; list_company_members_secure gives names).", ["company_id", "user_id", "role", "status", "created_at"], ["company_id", "user_id", "role", "status"], "created_at", "team colleagues seats roles"),
  table("job_invitations", CLIENT, "Invitations the client sent freelancers to apply to tasks: task, freelancer, message, status, expiry.", ["id", "job_id", "freelancer_user_id", "message", "status", "expires_at", "created_at", "updated_at"], ["id", "job_id", "freelancer_user_id", "status"], "updated_at", "invites invited sent invitations"),
  table("job_attachments", BOTH, "Files attached to a task: name, type, size, who uploaded them.", ["id", "job_id", "file_name", "content_type", "size_bytes", "uploaded_by_user_id", "created_at"], ["id", "job_id"], "created_at", "task files documents brief attachments"),
  table("saved_freelancers", CLIENT, "Freelancers the client saved, with list name and private notes.", ["freelancer_user_id", "collection_name", "private_notes", "created_at", "updated_at"], ["freelancer_user_id", "collection_name"], "updated_at", "saved talent shortlist bookmarks favourites"),
  table("client_briefings", CLIENT, "Ora's Monday briefings for the client: the week covered, the facts and summary, read or not.", ["id", "week_start", "period_from", "period_to", "facts", "summary", "ai", "plan", "read_at", "created_at"], ["id", "week_start"], "week_start", "monday briefing weekly summary report"),
  table("milestone_auto_releases", BOTH, "Automatic payment release of submitted milestones: status, when it releases, why it is paused or blocked.", ["milestone_id", "contract_id", "deliverable_id", "status", "auto_release_days", "release_due_at", "blocked_reason", "paused_at", "pause_reason", "approved_at", "released_at"], ["milestone_id", "contract_id", "status"], "updated_at", "auto release automatic payment countdown when paid"),
  table("contract_templates", CLIENT, "The client's contract agreement templates and the GoWorkora standard one: name, version, default, status.", ["id", "system_key", "name", "description", "version", "is_default", "status", "updated_at"], ["id", "status", "is_default"], "updated_at", "agreement templates contract terms legal"),

  // ---- Reading through the app's own functions ----
  rpc("job_ready_to_publish", CLIENT, false, "Whether one of the client's draft tasks has everything needed to publish (title, description, budget, skills).", { p_job_id: id("Task id") }, undefined, "can I publish complete missing"),
  rpc("freelancer_track_records", CLIENT, false, "Track records of several freelancers at once, to compare them.", { p_user_ids: list("The freelancers' user ids, up to 200") }, undefined, "compare freelancers on time history"),
  rpc("list_my_company_invitations", CLIENT, false, "Invitations the client received to join another company's team.", {}, [], "join company team invite"),
  rpc("preview_offer_agreement", CLIENT, false, "Preview the agreement text an offer to an applicant would carry, with a chosen template and terms.", { p_proposal_id: id("Proposal id"), p_template_id: id("Template id from contract_templates"), p_offered_rate_minor: cents("Offered hourly rate"), p_offered_budget_minor: cents("Offered fixed price"), p_estimated_duration: text("Estimated duration, for example 3 weeks") }, ["p_proposal_id", "p_template_id"], "contract agreement terms preview"),
  rpc("dispute_evidence_timeline", BOTH, false, "Evidence and events in one dispute, in order.", { p_dispute_id: id("Dispute id") }, undefined, "dispute files proof history"),
  rpc("milestone_auto_release_days", BOTH, false, "How many days after submission an unanswered milestone pays out automatically.", {}, [], "auto release days automatic approval"),
  rpc("list_user_conversations", BOTH, false, "The person's message threads: who with, last message, unread count.", { p_limit: int("How many, up to 100"), p_offset: int("How many to skip") }, [], "inbox chats messages threads"),
  rpc("list_conversation_messages", BOTH, false, "Messages in one conversation, newest first.", { p_conversation_id: id("Conversation id"), p_before: when("Only messages before this time"), p_limit: int("How many, up to 100") }, ["p_conversation_id"], "read chat history"),
  rpc("list_conversation_favorites", BOTH, false, "The conversations the person starred.", {}, [], "starred favourite chats"),

  // ---- Changes through the app's own functions (always a confirm button) ----
  rpc("mark_notification_read", BOTH, true, "Mark one notification as read.", { p_notification_id: id("Notification id") }, undefined, "dismiss alert"),
  rpc("mark_conversation_read", BOTH, true, "Mark a conversation's messages as read.", { p_conversation_id: id("Conversation id") }, undefined, "read chat clear unread"),
  rpc("set_conversation_favorite", BOTH, true, "Star or unstar a conversation.", { p_conversation_id: id("Conversation id"), p_is_favorite: bool("true to star, false to unstar") }, undefined, "favourite pin chat"),
  rpc("report_conversation_message", BOTH, true, "Report a message to GoWorkora's safety team.", { p_message_id: id("Message id"), p_reason: text("Reason", ["spam", "harassment", "fraud", "unsafe_content", "other"]), p_details: text("What happened") }, ["p_message_id", "p_reason"], "flag abuse scam message"),
  rpc("start_contract_conversation", BOTH, true, "Open (or create) the message thread for a contract and get its id.", { p_contract_id: id("Contract id") }, undefined, "chat with freelancer message thread"),
  rpc("start_invitation_conversation", BOTH, true, "Open (or create) the message thread for a task invitation and get its id.", { p_invitation_id: id("Invitation id") }, undefined, "chat about invite"),
  rpc("start_job_conversation", CLIENT, true, "Open (or start) a message thread with an applicant about their proposal and get its id.", { p_proposal_id: id("Proposal id") }, undefined, "message applicant chat candidate"),
  rpc("start_talent_conversation", CLIENT, true, "Send a first message (20–5000 characters) to a freelancer the client hasn't worked with, starting a private thread.", { p_freelancer_user_id: id("Freelancer's user id"), p_message: text("The introduction, 20 to 5000 characters"), p_client_generated_id: id("A new random UUID v4 for this message, so it is never sent twice") }, undefined, "contact freelancer reach out introduce"),
  rpc("request_account_change", BOTH, true, "Ask GoWorkora to deactivate or delete the person's account. Needs a recent sign-in; active contracts block it.", { p_request_type: text("What to do", ["deactivation", "deletion"]), p_reason: text("Why, optional") }, ["p_request_type"], "close account delete account deactivate"),
  rpc("respond_company_invitation", CLIENT, true, "Accept or decline an invitation to join a company's team.", { p_invitation_id: id("Company invitation id"), p_accept: bool("true to accept, false to decline") }, undefined, "join team company invite"),
  rpc("mark_client_briefing_read", CLIENT, true, "Mark a Monday briefing as read.", { p_briefing_id: id("Briefing id") }, undefined, "weekly summary read"),
  rpc("reorder_draft_milestones", CLIENT, true, "Put a contract's draft milestones in a new order (list every draft milestone once).", { p_contract_id: id("Contract id"), p_milestone_ids: list("All draft milestone ids, in the new order") }, undefined, "sort reorder stages"),
  rpc("set_job_video_intro", CLIENT, true, "Ask applicants to a task for a short video intro: off, welcome, or required.", { p_job_id: id("Task id"), p_mode: text("Video intro", ["off", "welcome", "required"]) }, undefined, "video introduction applicants"),
  rpc("update_saved_talent_details", CLIENT, true, "Move a saved freelancer to another list or change the client's private notes on them.", { p_freelancer_user_id: id("Freelancer's user id"), p_collection_name: text("List name, 1–80 characters"), p_private_notes: text("Private notes, up to 4000 characters") }, ["p_freelancer_user_id", "p_collection_name"], "notes shortlist rename list"),
  rpc("withdraw_proposal_offer", CLIENT, true, "Withdraw an offer the client sent that the freelancer hasn't answered yet.", { p_offer_id: id("Offer id"), p_reason: text("Optional reason") }, ["p_offer_id"], "cancel offer take back"),
  rpc("submit_talent_request", CLIENT, true, "Ask GoWorkora's team to find talent for the client by email.", { p_full_name: text("The client's name"), p_email: text("Email to reply to"), p_need: text("What they need, 20–2000 characters"), p_timeframe: text("When work should start", ["asap", "within_2_weeks", "within_month", "flexible"]), p_category: text("Category", CATEGORIES), p_budget_range: text("Budget range in USD", ["under_500", "500_2000", "2000_5000", "5000_15000", "15000_plus", "not_sure"]) }, ["p_full_name", "p_email", "p_need", "p_timeframe"], "managed find talent for me help hiring"),
  rpc("duplicate_contract_template", CLIENT, true, "Copy a contract template (or the GoWorkora standard one) into a new template the client can edit.", { p_source_id: id("Template id to copy"), p_name: text("Name for the copy") }, ["p_source_id"], "customise agreement copy template"),
  rpc("set_contract_template_archived", CLIENT, true, "Archive a contract template to hide it from new offers, or restore it.", { p_template_id: id("Template id"), p_archived: bool("true to archive, false to restore") }, undefined, "hide template restore"),
  rpc("set_default_contract_template", CLIENT, true, "Make one of the client's contract templates the default for new offers.", { p_template_id: id("Template id") }, undefined, "default agreement"),
  rpc("delete_contract_template", CLIENT, true, "Delete a contract template no offer or active contract uses.", { p_template_id: id("Template id") }, undefined, "remove template"),

  // ---- Changes the client screens make on tables ----
  write("client_profiles", "update", CLIENT, "Update the client's hiring profile: job title, categories hired for, project size, engagement type, urgency, billing country.", {
    job_title: text("The client's job title"),
    hiring_categories: list(`Categories they hire for, up to 20, from: ${CATEGORIES.join(", ")}`),
    typical_project_size: text("Typical project size", ["under-1k", "1k-5k", "5k-25k", "25k-plus", "ongoing"]),
    preferred_engagement_type: text("Preferred way of working", ["hourly", "fixed", "managed", "flexible"]),
    hiring_urgency: text("How soon they hire", ["now", "within_month", "within_quarter", "exploring"]),
    billing_country: text("Billing country, two-letter code in capitals, for example US"),
  }, [], { owner: "user_id", words: "edit profile hiring preferences job title" }),
  write("companies", "update", CLIENT, "Update the company the client owns: name, website, description, size, industry, country.", {
    id: id("Company id"),
    name: text("Company name, up to 160 characters"),
    website: text("Website link"),
    description: text("What the company does"),
    company_size: text("Company size", ["solo", "2-10", "11-50", "51-200", "201-500", "501-1000", "1001+"]),
    industry: text("Industry"),
    country_code: text("Country, two-letter code in capitals, for example US"),
  }, ["id"], { owner: "owner_user_id", key: "id", words: "edit company business details" }),
  write("jobs", "update", CLIENT, "Choose whether one of the client's task posts shows its budget and its engagement type.", { id: id("Task id"), show_budget: bool("Show the budget on the task post"), show_engagement: bool("Show hourly or fixed on the task post") }, ["id"], { owner: "client_user_id", key: "id", words: "hide budget show budget task post" }),
  write("job_attachments", "delete", CLIENT, "Remove a file the client attached to a task.", { id: id("Attachment id") }, ["id"], { owner: "uploaded_by_user_id", key: "id", words: "remove file delete attachment" }),
  write("notification_preferences", "update", BOTH, "Turn email notifications on or off: all email, or by kind (proposals, messages, contracts, Monday briefing…).", {
    email_enabled: bool("Any non-essential email at all"),
    email_new_jobs: bool("Tasks matching their skills"),
    email_proposals: bool("Proposals"),
    email_invitations: bool("Invitations"),
    email_messages: bool("Messages"),
    email_contracts: bool("Contracts"),
    email_milestones: bool("Milestones"),
    email_reviews: bool("Review reminders"),
    email_product_announcements: bool("Product news"),
    email_briefing: bool("Ora's Monday briefing (clients)"),
    email_managed_services: bool("Managed services updates (clients)"),
  }, [], { owner: "user_id", words: "email settings unsubscribe stop emails notification settings" }),
  write("support_requests", "insert", BOTH, "Send GoWorkora support a new help request.", {
    category: text("Category", ["account", "job", "proposal", "contract", "payment", "safety", "technical", "other"]),
    subject: text("Subject, 5–180 characters"),
    description: text("What's wrong, 20–10000 characters"),
    related_reference: text("Optional reference, like a task or contract title"),
  }, ["category", "subject", "description"], { owner: "user_id", words: "help ticket contact support problem" }),
];
