import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { addToBasket, basketTotals, merchandiseMarkup, readBasket, usd } from "../public/goworkora/pages/merchandise.js";
import { PUBLIC_ROUTES } from "../public/goworkora/routing/site-routes.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const PRODUCTS = [
  { id: "plan-track-tee", name: "Tee", description: "A tee.", category: "apparel", price_minor: 3200, sizes: ["S", "M"], image_path: "/assets/merch/plan-track-tee.svg", badge: "New" },
  { id: "sticker-pack", name: "Stickers", description: "Stickers.", category: "accessories", price_minor: 800, sizes: null, image_path: "/assets/merch/sticker-pack.svg", badge: null },
];

test("the shop is a public page at /merchandise", () => {
  assert.ok(PUBLIC_ROUTES.some((route) => route.path === "/merchandise" && route.access === "public"));
});

test("the basket merges lines, caps quantities and totals in US dollars", () => {
  let lines = addToBasket([], "plan-track-tee", "M", 1);
  lines = addToBasket(lines, "plan-track-tee", "M", 2);
  lines = addToBasket(lines, "plan-track-tee", "S", 1);
  lines = addToBasket(lines, "sticker-pack", null, 20);
  assert.deepEqual(lines, [
    { id: "plan-track-tee", size: "M", quantity: 3 },
    { id: "plan-track-tee", size: "S", quantity: 1 },
    { id: "sticker-pack", size: null, quantity: 10 },
  ]);
  const totals = basketTotals(lines, PRODUCTS);
  assert.equal(totals.subtotal, 4 * 3200 + 10 * 800);
  assert.equal(totals.count, 14);
  assert.equal(totals.freeShipping, true);
  assert.equal(usd(totals.subtotal), "$208.00");
  assert.equal(basketTotals([{ id: "sticker-pack", size: null, quantity: 1 }], PRODUCTS).toFreeShipping, 6700);
});

test("a stored basket that isn't valid is ignored", () => {
  const storage = (value) => ({ getItem: () => value });
  assert.deepEqual(readBasket(storage("not json")), []);
  assert.deepEqual(readBasket(storage(JSON.stringify([{ id: 5 }, { id: "sticker-pack", quantity: 0 }, { id: "sticker-pack", quantity: 2 }]))), [{ id: "sticker-pack", quantity: 2 }]);
});

test("the page shows prices, sizes, shipping and an order confirmation", () => {
  const html = merchandiseMarkup(PRODUCTS, { search: "?order=GW-M-20261209-ABC123" });
  assert.match(html, /\$32\.00/);
  assert.match(html, /name="size-plan-track-tee" value="M"/);
  assert.match(html, /One size/);
  assert.match(html, /Thank you — your order is in\./);
  assert.match(html, /GoWorkora never sees your card details\./);
  assert.doesNotMatch(merchandiseMarkup(PRODUCTS, { search: "?order=<script>" }), /<script>/);
});

test("checkout prices come from the database, never the browser", async () => {
  const [fn, sql, webhook, config] = await Promise.all([
    read("supabase/functions/merch-checkout/index.ts"), read("supabase/migrations/20261209120000_merchandise.sql"),
    read("supabase/functions/stripe-webhook/index.ts"), read("supabase/config.toml"),
  ]);
  assert.match(fn, /from\("merch_products"\)\.select\("id, name, price_minor, currency, sizes, active"\)/);
  assert.match(fn, /unit_amount: item\.unit_minor/);
  assert.doesNotMatch(fn, /unit_amount: [^,]*body/);
  assert.match(fn, /requestOriginAllowed\(request\)/, "only from GoWorkora pages");
  assert.match(fn, /merch_rate_limited/, "throttled");
  assert.match(sql, /currency text not null default 'USD' check \(currency = 'USD'\)/);
  assert.match(sql, /grant execute on function public\.process_merch_webhook_event\(text, text, jsonb\) to service_role;/);
  assert.match(sql, /revoke all on public\.merch_orders from anon, authenticated;/);
  assert.match(webhook, /process_merch_webhook_event/);
  assert.match(config, /\[functions\.merch-checkout\]\n[^\[]*verify_jwt = false/);
});
