import assert from "node:assert/strict";
import test from "node:test";

import { accountBreadcrumb, freelancerSetupSteps, moneyByCurrency, restrictedAccountCopy } from "../public/goworkora/pages/account-pages.js";
import { OFFER_FEE_NOTE, offerAgreementPanelMarkup } from "../public/goworkora/features/contracts/offer-agreement.js";

const money = (...args) => moneyByCurrency(...args).replace(/\u00a0/g, " ");

test("money from several currencies is shown in USD with other currencies labelled, never mixed symbols", () => {
  assert.equal(money([{ currency: "USD", released_minor: 270000 }], "released_minor"), "$2,700.00");
  assert.equal(money([{ currency: "AUD", released_minor: 135000 }, { currency: "USD", released_minor: 270000 }], "released_minor"), "$2,700.00 + AUD 1,350.00");
  assert.equal(money([{ currency: "AUD", released_minor: 135000 }], "released_minor"), "AUD 1,350.00");
  assert.equal(money([{ currency: "USD", amount_minor: 1000 }, { currency: "USD", amount_minor: 2500 }], "amount_minor"), "$35.00");
  assert.equal(money([{ currency: "AUD", pending_minor: 0 }], "pending_minor"), "$0.00");
  assert.equal(money([], "released_minor"), "");
  assert.doesNotMatch(money([{ currency: "AUD", x: 100 }, { currency: "USD", x: 100 }], "x"), /A\$/);
});

test("first-run freelancers get three steps, with the next one they can act on highlighted", () => {
  const fresh = freelancerSetupSteps({ percent: 40, next: "Add a clear photo of your face", onboardingCompleted: false, reviewStatus: "draft", payoutReady: false });
  assert.deepEqual(fresh.map((step) => step.state), ["current", "todo", "todo"]);
  assert.equal(fresh[0].primary, true);
  assert.match(fresh[0].body, /clear photo/);

  const waiting = freelancerSetupSteps({ percent: 96, onboardingCompleted: true, reviewStatus: "pending", payoutReady: false });
  assert.deepEqual(waiting.map((step) => step.state), ["done", "current", "todo"]);
  assert.equal(waiting[2].primary, true, "payouts can be set up while approval is pending");

  const changes = freelancerSetupSteps({ onboardingCompleted: true, reviewStatus: "changes_requested" });
  assert.equal(changes[0].label, "Make the requested changes");
  assert.equal(changes[0].state, "current");

  const payouts = freelancerSetupSteps({ onboardingCompleted: true, reviewStatus: "approved", payoutReady: false });
  assert.deepEqual(payouts.map((step) => step.state), ["done", "done", "current"]);

  assert.equal(freelancerSetupSteps({ onboardingCompleted: true, reviewStatus: "approved", payoutReady: true }), null);
  assert.equal(freelancerSetupSteps({ reviewStatus: "unknown" }), null);
});

test("settings sub-pages lead back to Settings", () => {
  assert.match(accountBreadcrumb("/app/settings/security"), /href="\/app\/settings"[^>]*>.*Settings/);
  assert.match(accountBreadcrumb("/app/company/members"), /Company profile/);
  assert.equal(accountBreadcrumb("/app/settings"), "");
  assert.equal(accountBreadcrumb("/app/client"), "");
});

test("an active account on the restricted page is told it is fine", () => {
  const copy = restrictedAccountCopy("active");
  assert.equal(copy.active, true);
  assert.match(copy.title, /good standing/);
  assert.doesNotMatch(restrictedAccountCopy("suspended").body, /moderation evidence/);
});

test("the freelancer sees the 10% fee next to the agreement checkbox", () => {
  const markup = offerAgreementPanelMarkup({ body: "Terms", sha256: "abc", template_name: "Standard" }, { isClient: false, pending: true });
  assert.match(OFFER_FEE_NOTE, /10%/);
  assert.ok(markup.indexOf("10%") < markup.indexOf('id="ag-agree"'));
  assert.doesNotMatch(offerAgreementPanelMarkup({ body: "Terms" }, { isClient: true, pending: true }), /10%/);
});
