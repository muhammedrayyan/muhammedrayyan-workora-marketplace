// The merchandise shop (/merchandise). Products and prices come from
// public.merch_products; the basket lives in this browser (localStorage, a
// convenience only) and checkout runs through the merch-checkout Edge
// Function, which re-reads every price before creating the Stripe Checkout
// (USD, test mode). Anyone can buy, signed in or not.

import { loadPaymentMode } from "../shared/payment-mode.js";

export const MERCH_PATH = "/merchandise";
const BASKET_KEY = "goworkora.merch.basket";
const FREE_SHIPPING_FROM_MINOR = 7500;
const MAX_QUANTITY = 10;
const CATEGORIES = [["all", "Everything"], ["apparel", "Apparel"], ["accessories", "Accessories"], ["desk", "Desk"]];

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
/** 3200 → "$32.00" */
export const usd = (minor) => `$${(Math.max(0, Number(minor) || 0) / 100).toFixed(2)}`;

/* Basket ------------------------------------------------------------------- */
export function readBasket(storage = globalThis.localStorage) {
  try {
    const lines = JSON.parse(storage?.getItem(BASKET_KEY) || "[]");
    return Array.isArray(lines) ? lines.filter((line) => line && typeof line.id === "string" && Number.isInteger(line.quantity) && line.quantity > 0).slice(0, 20) : [];
  } catch {
    return [];
  }
}
function writeBasket(lines, storage = globalThis.localStorage) {
  try { storage?.setItem(BASKET_KEY, JSON.stringify(lines)); } catch { /* storage blocked: the basket lasts for this page view */ }
}
/** Adds a product (and size) to the basket, merging with the same line. */
export function addToBasket(lines, id, size, quantity = 1) {
  const next = lines.map((line) => ({ ...line }));
  const same = next.find((line) => line.id === id && (line.size || null) === (size || null));
  if (same) same.quantity = Math.min(MAX_QUANTITY, same.quantity + quantity);
  else next.push({ id, size: size || null, quantity: Math.min(MAX_QUANTITY, quantity) });
  return next;
}
/** Totals for the lines whose products are known. */
export function basketTotals(lines, products) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const known = lines.filter((line) => byId.has(line.id));
  const subtotal = known.reduce((sum, line) => sum + byId.get(line.id).price_minor * line.quantity, 0);
  const count = known.reduce((sum, line) => sum + line.quantity, 0);
  return { subtotal, count, freeShipping: subtotal >= FREE_SHIPPING_FROM_MINOR, toFreeShipping: Math.max(0, FREE_SHIPPING_FROM_MINOR - subtotal) };
}

/* Markup ------------------------------------------------------------------- */
function productCard(product) {
  const sizes = Array.isArray(product.sizes) ? product.sizes : null;
  return `<article class="merch-card" data-merch-card="${escapeHtml(product.id)}" data-category="${escapeHtml(product.category)}">
    <div class="merch-card-image"><img src="${escapeHtml(`.${product.image_path}`)}" alt="${escapeHtml(product.name)}" loading="lazy" width="600" height="600">${product.badge ? `<span class="merch-badge">${escapeHtml(product.badge)}</span>` : ""}</div>
    <div class="merch-card-body">
      <div class="merch-card-heading"><h3>${escapeHtml(product.name)}</h3><strong>${usd(product.price_minor)}</strong></div>
      <p>${escapeHtml(product.description)}</p>
      ${sizes ? `<fieldset class="merch-sizes"><legend>Size</legend>${sizes.map((size) => `<label><input type="radio" name="size-${escapeHtml(product.id)}" value="${escapeHtml(size)}"><span>${escapeHtml(size)}</span></label>`).join("")}</fieldset>` : '<p class="merch-one-size">One size</p>'}
      <button type="button" class="merch-add" data-merch-add="${escapeHtml(product.id)}">Add to basket</button>
      <p class="merch-card-status" role="status" aria-live="polite"></p>
    </div>
  </article>`;
}

function orderBanner(search) {
  const order = new URLSearchParams(search || "").get("order") || "";
  if (order === "cancelled") return '<div class="merch-banner" role="status"><strong>Checkout cancelled.</strong> Nothing was charged, and your basket is still here.</div>';
  if (/^GW-M-\d{8}-[A-Z0-9]{6}$/.test(order)) return `<div class="merch-banner merch-banner--success" role="status"><strong>Thank you — your order is in.</strong> Your reference is <span class="merch-ref">${escapeHtml(order)}</span>. Stripe emails your receipt, and we’ll email you when it ships.</div>`;
  return "";
}

export function merchandiseMarkup(products, { search = "", error = false } = {}) {
  if (error) return '<div class="public-state"><h2>The shop could not be loaded</h2><p>Please refresh the page in a moment.</p></div>';
  if (!products.length) return '<div class="public-state"><h2>New merchandise is on its way</h2><p>Check back soon.</p></div>';
  return `<section class="merch-shop" data-merch>
    ${orderBanner(search)}
    <div class="merch-toolbar">
      <div class="merch-filters" role="group" aria-label="Show">${CATEGORIES.filter(([key]) => key === "all" || products.some((product) => product.category === key)).map(([key, label], index) => `<button type="button" data-merch-filter="${key}" aria-pressed="${index === 0}">${escapeHtml(label)}</button>`).join("")}</div>
      <p class="merch-shipping-note">Free standard shipping on orders over ${usd(FREE_SHIPPING_FROM_MINOR)} · Prices in US dollars</p>
    </div>
    <div class="merch-grid">${products.map(productCard).join("")}</div>
    <section class="merch-info" aria-label="Shipping and payment">
      <div><h3>Shipping</h3><p>Standard shipping is $6.00 (5–10 business days), free on orders over ${usd(FREE_SHIPPING_FROM_MINOR)}. Express is $15.00 (2–4 business days). You choose at checkout.</p></div>
      <div><h3>Secure payment</h3><p>Checkout is handled by Stripe. GoWorkora never sees your card details.</p></div>
      <div><h3>Questions about an order?</h3><p>Write to us through the <a href="/contact?subject=support" data-route="/contact?subject=support">contact page</a> with your order reference.</p></div>
    </section>
    <button type="button" class="merch-basket-button" data-merch-open aria-haspopup="dialog" aria-controls="merch-basket" hidden><span>Basket</span><b data-merch-count>0</b><small data-merch-total></small></button>
    <dialog class="merch-basket" id="merch-basket" aria-labelledby="merch-basket-title">
      <header><h2 id="merch-basket-title">Your basket</h2><button type="button" class="merch-close" data-merch-close aria-label="Close basket">×</button></header>
      <div class="merch-lines" data-merch-lines></div>
      <footer>
        <p class="merch-free" data-merch-free></p>
        <div class="merch-subtotal"><span>Subtotal</span><strong data-merch-subtotal>$0.00</strong></div>
        <p class="merch-small">Shipping is added at checkout.</p>
        <button type="button" class="merch-checkout" data-merch-checkout>Checkout securely</button>
        <p class="merch-small" data-merch-test hidden>Stripe test mode: no real card is charged.</p>
        <p class="merch-error" role="alert" data-merch-error></p>
      </footer>
    </dialog>
  </section>`;
}

/** The page for the public router (publicPageContent). */
export async function merchandisePage({ supabase, search = "" } = {}) {
  const { data, error } = supabase
    ? await supabase.from("merch_products").select("id, name, description, category, price_minor, currency, sizes, image_path, badge, sort_order").eq("active", true).order("sort_order")
    : { data: [], error: null };
  const products = data || [];
  merchState.products = products;
  return {
    eyebrow: "GoWorkora merchandise",
    title: "Wear the way you work.",
    intro: "Tees, hoodies and desk things for people who plan the work, track it and get paid for it.",
    description: "GoWorkora merchandise: tees, hoodies, caps, mugs, notebooks, totes and stickers, shipped worldwide.",
    body: merchandiseMarkup(products, { search, error: Boolean(error) }),
    actions: [],
  };
}

/* Behaviour ---------------------------------------------------------------- */
const merchState = { products: [] };

function renderBasket(root, lines) {
  const products = merchState.products;
  const byId = new Map(products.map((product) => [product.id, product]));
  const totals = basketTotals(lines, products);
  const button = root.querySelector("[data-merch-open]");
  if (button) {
    button.hidden = totals.count === 0;
    button.querySelector("[data-merch-count]").textContent = String(totals.count);
    button.querySelector("[data-merch-total]").textContent = usd(totals.subtotal);
  }
  const list = root.querySelector("[data-merch-lines]");
  if (!list) return;
  list.innerHTML = lines.filter((line) => byId.has(line.id)).map((line, index) => {
    const product = byId.get(line.id);
    return `<div class="merch-line"><img src="${escapeHtml(`.${product.image_path}`)}" alt="" width="64" height="64"><div><strong>${escapeHtml(product.name)}</strong>${line.size ? `<small>Size ${escapeHtml(line.size)}</small>` : ""}<small>${usd(product.price_minor)} each</small></div>
      <div class="merch-qty" role="group" aria-label="Quantity of ${escapeHtml(product.name)}"><button type="button" data-merch-step="${index}" data-delta="-1" aria-label="One fewer">−</button><span>${line.quantity}</span><button type="button" data-merch-step="${index}" data-delta="1" aria-label="One more"${line.quantity >= MAX_QUANTITY ? " disabled" : ""}>+</button></div>
      <button type="button" class="merch-remove" data-merch-remove="${index}">Remove</button></div>`;
  }).join("") || '<p class="merch-empty">Your basket is empty.</p>';
  root.querySelector("[data-merch-subtotal]").textContent = usd(totals.subtotal);
  root.querySelector("[data-merch-free]").textContent = totals.count ? (totals.freeShipping ? "Free standard shipping on this order." : `Add ${usd(totals.toFreeShipping)} more for free standard shipping.`) : "";
  root.querySelector("[data-merch-checkout]").disabled = totals.count === 0;
}

/** Wires the shop after the page is drawn. */
export function bindMerchandise(root, supabase) {
  const shop = root.querySelector("[data-merch]");
  if (!shop) return;
  let lines = readBasket();
  // Back from a completed order: start a fresh basket.
  if (/[?&]order=GW-M-/.test(globalThis.location?.search || "")) { lines = []; writeBasket(lines); }
  const dialog = shop.querySelector("#merch-basket");
  const update = (next) => { lines = next; writeBasket(lines); renderBasket(shop, lines); };
  renderBasket(shop, lines);

  shop.querySelectorAll("[data-merch-filter]").forEach((button) => button.addEventListener("click", () => {
    const category = button.dataset.merchFilter;
    shop.querySelectorAll("[data-merch-filter]").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
    shop.querySelectorAll("[data-merch-card]").forEach((card) => { card.hidden = category !== "all" && card.dataset.category !== category; });
  }));

  shop.querySelectorAll("[data-merch-add]").forEach((button) => button.addEventListener("click", () => {
    const card = button.closest("[data-merch-card]");
    const product = merchState.products.find((item) => item.id === button.dataset.merchAdd);
    const status = card.querySelector(".merch-card-status");
    const size = card.querySelector("input[type=radio]:checked")?.value || null;
    if (product?.sizes && !size) { status.textContent = "Choose a size first."; status.classList.add("is-error"); card.querySelector(".merch-sizes input")?.focus(); return; }
    status.classList.remove("is-error");
    update(addToBasket(lines, product.id, size, 1));
    status.textContent = size ? `Added size ${size} to your basket.` : "Added to your basket.";
  }));

  shop.querySelector("[data-merch-open]")?.addEventListener("click", () => { dialog.showModal?.(); });
  shop.querySelector("[data-merch-close]")?.addEventListener("click", () => dialog.close?.());
  dialog?.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  shop.querySelector("[data-merch-lines]")?.addEventListener("click", (event) => {
    const step = event.target.closest("[data-merch-step]");
    const remove = event.target.closest("[data-merch-remove]");
    if (step) {
      const index = Number(step.dataset.merchStep);
      const next = lines.map((line) => ({ ...line }));
      next[index].quantity = Math.min(MAX_QUANTITY, next[index].quantity + Number(step.dataset.delta));
      update(next.filter((line) => line.quantity > 0));
    } else if (remove) {
      update(lines.filter((_, index) => index !== Number(remove.dataset.merchRemove)));
    }
  });

  const testNote = shop.querySelector("[data-merch-test]");
  if (testNote) loadPaymentMode(supabase).then((mode) => { testNote.hidden = !mode.testMode; }).catch(() => {});
  shop.querySelector("[data-merch-checkout]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const error = shop.querySelector("[data-merch-error]");
    error.textContent = "";
    button.disabled = true;
    button.textContent = "Opening secure checkout…";
    try {
      const { data, error: failure } = await supabase.functions.invoke("merch-checkout", { body: { items: lines } });
      if (failure || !data?.checkoutUrl) {
        let message = "Checkout couldn't start. Please try again.";
        try { message = (await failure?.context?.json?.())?.message || message; } catch { /* keep the general message */ }
        throw new Error(message);
      }
      globalThis.location.assign(data.checkoutUrl);
    } catch (problem) {
      error.textContent = problem.message;
      button.disabled = false;
      button.textContent = "Checkout securely";
    }
  });
}
