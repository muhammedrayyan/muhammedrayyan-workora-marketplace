// GoWorkora transactional email template.
//
// Email clients ignore <style> blocks and CSS variables, so the Nocturne brand
// colours are written inline and the layout uses nested tables. The wordmark is
// a hosted PNG with a text fallback, so the brand still reads when images are
// blocked. Keep this module free of Deno globals so it can be rendered in tests.

export type EmailTemplateRow = {
  notification_type: string;
  template_data: Record<string, unknown>;
};

const BRAND = Object.freeze({
  gold: "#ffb000",
  ink: "#141416",
  text: "#2b2b30",
  muted: "#6b6b72",
  page: "#f4f3ef",
  card: "#ffffff",
  line: "#e6e4dc",
  font: "'Geist','Inter','Helvetica Neue',Arial,sans-serif",
});

export function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character] || character);
}

export function safeTitle(value: unknown) {
  const title = String(value ?? "GoWorkora update").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  return title || "GoWorkora update";
}

export function safeActionUrl(value: unknown, siteUrl: string) {
  const hash = typeof value === "string" && /^#[A-Za-z0-9_/?=&.-]+$/.test(value) ? value : "#notifications";
  return `${siteUrl.replace(/\/$/, "")}/${hash}`;
}

/** "GoWorkora: <title>", without repeating the brand when the title already has it. */
export function emailSubject(title: string) {
  return /\bGoWorkora\b/.test(title) ? title : `GoWorkora: ${title}`;
}

/** Button text: a short verb phrase from the queue, or a safe default. */
export function actionLabel(value: unknown) {
  const label = typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim().slice(0, 40) : "";
  return /^[A-Za-z][A-Za-z ]*$/.test(label) ? label : "Open GoWorkora";
}

export function emailMarkup(row: EmailTemplateRow, siteUrl: string) {
  const title = safeTitle(row.template_data.title);
  const rawBody = String(row.template_data.body ?? "").trim().slice(0, 500);
  // Message emails name the sender and the job or contract, never the
  // message text itself; the reader signs in to read it.
  const body = row.notification_type === "new_message"
    ? `${rawBody || "You have a new private message in GoWorkora."} Sign in to read and reply.`
    : rawBody || "There is a new update in your GoWorkora account.";
  const buttonLabel = actionLabel(row.template_data.action_label);
  const base = siteUrl.replace(/\/$/, "");
  const actionUrl = safeActionUrl(row.template_data.action_url, base);
  const logoUrl = `${base}/assets/brand/goworkora-wordmark-email.png`;
  const settingsUrl = `${base}/app/settings/notifications`;
  const b = BRAND;
  const preheader = escapeHtml(body.slice(0, 140));
  return {
    subject: emailSubject(title),
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background-color:${b.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${b.page};">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${b.page}" style="background-color:${b.page};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 4px 20px 4px;">
<a href="${escapeHtml(base)}/" style="text-decoration:none;color:${b.ink};"><img src="${escapeHtml(logoUrl)}" width="150" height="50" alt="GoWorkora" style="display:block;border:0;outline:none;width:150px;height:50px;font-family:${b.font};font-size:24px;font-weight:800;color:${b.ink};"></a>
</td></tr>
<tr><td bgcolor="${b.card}" style="background-color:${b.card};border:1px solid ${b.line};border-radius:16px;overflow:hidden;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td height="4" bgcolor="${b.gold}" style="height:4px;line-height:4px;font-size:0;background-color:${b.gold};border-radius:16px 16px 0 0;">&nbsp;</td></tr>
<tr><td style="padding:32px 32px 8px 32px;font-family:${b.font};">
<p style="margin:0 0 10px 0;font-size:12px;line-height:16px;letter-spacing:1.5px;text-transform:uppercase;font-weight:700;color:${b.muted};">Account update</p>
<h1 style="margin:0 0 14px 0;font-size:24px;line-height:30px;font-weight:700;color:${b.ink};">${escapeHtml(title)}</h1>
<p style="margin:0;font-size:16px;line-height:25px;color:${b.text};">${escapeHtml(body)}</p>
</td></tr>
<tr><td style="padding:24px 32px 32px 32px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td bgcolor="${b.gold}" style="background-color:${b.gold};border-radius:999px;">
<a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:13px 26px;font-family:${b.font};font-size:15px;line-height:20px;font-weight:700;color:${b.ink};text-decoration:none;border-radius:999px;">${escapeHtml(buttonLabel)}</a>
</td></tr></table>
</td></tr>
</table>
</td></tr>
<tr><td style="padding:20px 4px 0 4px;font-family:${b.font};font-size:12px;line-height:18px;color:${b.muted};">
You received this transactional message because of activity on your GoWorkora account. Manage non-essential email preferences in <a href="${escapeHtml(settingsUrl)}" style="color:${b.ink};text-decoration:underline;">your GoWorkora settings</a>.<br>GoWorkora &middot; Hire Better. Work Smarter.
</td></tr>
</table>
</td></tr>
</table>
</body></html>`,
  };
}
