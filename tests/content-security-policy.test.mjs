import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const staticRoot = new URL("../public/goworkora/", import.meta.url);

async function filesUnder(directory, extensions) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) found.push(...(await filesUnder(url, extensions)));
    else if (extensions.some((extension) => entry.name.endsWith(extension))) found.push(url);
  }
  return found;
}

const relativeName = (url) => url.href.slice(staticRoot.href.length);

function scriptSource(html) {
  const policy = html.match(
    /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/,
  )?.[1];
  assert.ok(policy, "page must declare a Content-Security-Policy");
  const directive = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("script-src "));
  assert.ok(directive, "policy must declare script-src");
  return { policy, directive };
}

test("no static page allows inline script execution", async () => {
  const pages = await filesUnder(staticRoot, [".html"]);
  assert.ok(pages.length >= 3);
  for (const page of pages) {
    const html = await readFile(page, "utf8");
    const { policy, directive } = scriptSource(html);
    const name = relativeName(page);
    assert.doesNotMatch(directive, /'unsafe-inline'|'unsafe-eval'|\*/, name);
    assert.match(directive, /'self'/, name);
    assert.match(policy, /object-src 'none'/, name);
    assert.match(policy, /base-uri 'self'/, name);
  }
});

test("static pages contain no inline scripts", async () => {
  for (const page of await filesUnder(staticRoot, [".html"])) {
    const html = await readFile(page, "utf8");
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
      assert.match(tag, /\ssrc="/, `${relativeName(page)}: ${tag}`);
    }
    // Every script element must be empty: no code between the tags.
    for (const [, body] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      assert.equal(body.trim(), "", relativeName(page));
    }
  }
});

test("no markup or generated markup uses inline event-handler attributes", async () => {
  const sources = await filesUnder(staticRoot, [".html", ".js"]);
  // An on* attribute inside an HTML tag or a markup template string.
  const inlineHandler =
    /<[a-z][a-z0-9-]*\b[^<>]*?\son[a-z]+\s*=\s*(?:["'`]|\$\{)/i;
  for (const file of sources) {
    const contents = await readFile(file, "utf8");
    assert.doesNotMatch(contents, inlineHandler, relativeName(file));
    assert.doesNotMatch(contents, /setAttribute\(\s*["'`]on[a-z]+["'`]/i, relativeName(file));
    assert.doesNotMatch(contents, /href\s*=\s*["'`]javascript:/i, relativeName(file));
  }
});

test("boot scripts run synchronously in <head> before first paint", async () => {
  const html = await readFile(new URL("index.html", staticRoot), "utf8");
  const head = html.slice(0, html.indexOf("</head>"));
  for (const name of ["frame-guard", "theme-init", "route-base"]) {
    const tag = head.match(
      new RegExp(`<script src="\\./boot/${name}\\.js\\?v=[^"]+"[^>]*>`),
    )?.[0];
    assert.ok(tag, `${name} must load from <head>`);
    assert.doesNotMatch(tag, /\b(?:defer|async|type="module")\b/, name);
  }
  // The base element must precede the boot scripts that resolve against it.
  assert.ok(head.indexOf('<base id="goworkora-base"') < head.indexOf("./boot/frame-guard.js"));
  assert.ok(head.indexOf("./boot/frame-guard.js") < head.indexOf("<link rel=\"stylesheet\""));
  assert.match(html, /<script type="module" src="\.\/main\.js\?v=[^"]+"><\/script>\s*<\/body>/);
});
