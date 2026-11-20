// The single GoWorkora category list. Jobs, skills, freelancer profiles and
// client hiring preferences all use these names, so the job editor, Find work
// filters, onboarding and the freelancer feed compare like with like.
// Mirrors public.canonical_marketplace_category() in
// supabase/migrations/20261120151142_unify_marketplace_categories.sql.

export const MARKETPLACE_CATEGORIES = Object.freeze([
  "Admin & Support",
  "Data Science",
  "Design & Creative",
  "Development & IT",
  "Finance & Accounting",
  "Healthcare",
  "Sales & Marketing",
  "Writing & Translation",
]);

/** Legacy names (lower-case) that older jobs and profiles used. */
export const LEGACY_CATEGORY_MAP = Object.freeze({
  "administrative support": "Admin & Support",
  administration: "Admin & Support",
  "customer support": "Admin & Support",
  operations: "Admin & Support",
  "virtual assistance": "Admin & Support",
  "project management": "Admin & Support",
  "data & analytics": "Data Science",
  "data and analytics": "Data Science",
  "ai services": "Data Science",
  "design and creative": "Design & Creative",
  creative: "Design & Creative",
  "software development": "Development & IT",
  engineering: "Development & IT",
  "it support": "Development & IT",
  "quality assurance": "Development & IT",
  "finance & consulting": "Finance & Accounting",
  finance: "Finance & Accounting",
  "healthcare administration": "Healthcare",
  marketing: "Sales & Marketing",
  sales: "Sales & Marketing",
  "sales and marketing": "Sales & Marketing",
  writing: "Writing & Translation",
});

/** Returns the unified category name for any current or legacy value. */
export function canonicalCategory(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const key = text.toLowerCase();
  const exact = MARKETPLACE_CATEGORIES.find((item) => item.toLowerCase() === key);
  return exact || LEGACY_CATEGORY_MAP[key] || text;
}
