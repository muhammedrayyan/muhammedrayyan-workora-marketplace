// Notification titles and bodies are stored server-side and some older rows
// still carry the pre-rebrand name or payment-environment wording ("in Stripe
// test mode"). The payments pages show a dedicated test-mode indicator, so the
// activity feed keeps the message itself clean.
export function notificationDisplayText(value) {
  return String(value || "")
    .replace(/\bWorkora\b/g, "GoWorkora")
    .replace(/\s+in (?:Stripe )?test mode(?=[.!]?\s*$|[.,;])/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
