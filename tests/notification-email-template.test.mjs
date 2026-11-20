import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("notification emails use the GoWorkora brand in an email-safe layout", async () => {
  const template = await text("../supabase/functions/notification-email-worker/email-template.ts");
  assert.match(template, /#ffb000/i, "gold accent from the Nocturne palette");
  assert.doesNotMatch(template, /c9ff4a/i, "the old lime badge is gone");
  assert.match(template, /goworkora-wordmark-email\.png/, "hosted wordmark");
  assert.match(template, /alt="GoWorkora"/, "wordmark has a text fallback when images are blocked");
  assert.match(template, /role="presentation"/, "table layout for email clients");
  assert.doesNotMatch(template.slice(template.indexOf("html: `")), /<style[\s>]/i, "no <style> blocks: styles are inline");
  assert.doesNotMatch(template, /var\(--/, "no CSS variables, which email clients ignore");
  assert.match(template, /escapeHtml\(title\)/, "titles are escaped");
});

test("the email subject does not repeat the brand", async () => {
  const template = await text("../supabase/functions/notification-email-worker/email-template.ts");
  assert.match(template, /\\bGoWorkora\\b\/\.test\(title\) \? title : `GoWorkora: \$\{title\}`/);
});

test("the worker renders through the shared template module", async () => {
  const worker = await text("../supabase/functions/notification-email-worker/index.ts");
  assert.match(worker, /import \{ emailMarkup \} from "\.\/email-template\.ts"/);
  assert.match(worker, /emailMarkup\(row, requiredEnv\("WORKORA_SITE_URL"\)\)/);
  const [source, artifact] = await Promise.all([
    stat(new URL("../public/goworkora/assets/brand/goworkora-wordmark-email.png", import.meta.url)),
    stat(new URL("../github-pages-dist/assets/brand/goworkora-wordmark-email.png", import.meta.url)),
  ]);
  assert.ok(source.size < 100_000, "the email wordmark stays small");
  assert.equal(source.size, artifact.size);
});
