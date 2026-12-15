// Notification titles and bodies are stored server-side and some older rows
// still carry the pre-rebrand name or payment-environment wording ("in Stripe
// test mode"). The payments pages show a dedicated test-mode indicator, so the
// activity feed keeps the message itself clean. GoSparks were renamed
// Sparks; older rows and server messages still say GoSparks.
export function sparksText(value) {
  return String(value ?? "").replace(/\bGoSparks\b/g, "Sparks").replace(/\bGoSpark\b/g, "Spark");
}

export function notificationDisplayText(value) {
  return sparksText(value)
    .replace(/\bWorkora\b/g, "GoWorkora")
    .replace(/\s+in (?:Stripe )?test mode(?=[.!]?\s*$|[.,;])/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
