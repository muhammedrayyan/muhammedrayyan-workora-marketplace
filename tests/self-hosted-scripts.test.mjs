import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";

const index = readFileSync(new URL("../public/goworkora/index.html", import.meta.url), "utf8");
const main = readFileSync(new URL("../public/goworkora/main.js", import.meta.url), "utf8");

test("scripts are only loaded from the site itself", () => {
  const csp = index.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
  const scriptSrc = csp.split(";").map((part) => part.trim()).find((part) => part.startsWith("script-src"));
  assert.equal(scriptSrc, "script-src 'self'");
  assert.doesNotMatch(main, /https:\/\/cdn\./);
});

test("the Supabase client bundle the app imports exists", () => {
  const path = main.match(/from '(\.\/vendor\/supabase-js-[\d.]+\.js)'/)[1];
  assert.ok(existsSync(new URL(`../public/goworkora/${path.slice(2)}`, import.meta.url)));
});
