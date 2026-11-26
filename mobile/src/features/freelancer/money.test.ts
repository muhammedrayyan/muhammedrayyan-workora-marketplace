import * as webPaymentMode from "../../../../public/goworkora/shared/payment-mode.js";
import * as webSecurity from "../../../../public/goworkora/shared/security.js";
import * as webContracts from "../../../../public/goworkora/features/contracts/workflow.js";
import * as webJobs from "../../../../public/goworkora/features/jobs/workflow.js";
import * as webPayments from "../../../../public/goworkora/features/payments/workflow.js";
import * as webTalent from "../../../../public/goworkora/features/talent/workflow.js";
import { safeContractError, safeMarketplaceError, safePaymentError, safeTalentError } from "@/api/errors";

import {
  financialMetric,
  humanStatus,
  isStripeTestMode,
  ledgerDelta,
  ledgerEntryTitle,
  paymentCopy,
  safeStripeNavigationUrl,
  statementEligible,
  transactionDisplayMinor,
  transactionLabel,
  type TransactionRow,
} from "./money";

const ERRORS = [
  null,
  "",
  { message: "Your profile needs to be approved before you can submit proposals." },
  { message: "account_restricted" },
  { message: "This job is only open to freelancers based in Australia." },
  { message: "Only an active proposal can be declined" },
  { message: "Not enough GoSparks" },
  { message: 'duplicate key value violates unique constraint "proposals_active"' },
  { message: "Job is not accepting proposals" },
  { message: "application deadline has passed" },
  { message: "offer is no longer awaiting a response" },
  { message: "new row violates row-level security policy" },
  { message: "permission denied for table x", code: "42501" },
  { message: "TypeError: Network request failed" },
  { message: "Failed to fetch" },
  { message: "dispute is open on this contract" },
  { message: "Invalid milestone transition" },
  { message: "deliverable upload rejected" },
  { message: "JWT expired" },
  { message: "connected account is not ready" },
  { message: "already processed (idempotency)" },
  { message: "Active invitation already exists" },
  { message: "Invitation scope does not match account role" },
  { message: "some unknown failure" },
];

describe("error wording parity", () => {
  it.each(ERRORS.map((error, index) => [index, error]))("maps errors like the web (%i)", (_index, error) => {
    // The schema-cache line keeps app wording (no page to refresh); every other rule matches.
    expect(safeMarketplaceError(error)).toBe(webJobs.safeMarketplaceError(error));
    expect(safeContractError(error)).toBe(webContracts.safeContractError(error));
    expect(safePaymentError(error)).toBe(webPayments.safePaymentError(error));
    expect(safeTalentError(error)).toBe(webTalent.safeTalentError(error));
  });
});

describe("payments parity", () => {
  it("uses the same test-mode decision and checkout wording", () => {
    for (const [flags, env] of [
      [{}, "production"],
      [{ stripe_live_payments: true }, "production"],
      [{ stripe_live_payments: true }, "development"],
      [null, "development"],
    ] as const) {
      expect(isStripeTestMode(flags, env)).toBe(webPaymentMode.isStripeTestMode(flags, env));
    }
    for (const testMode of [true, false]) {
      const web = webPaymentMode.paymentCopy(testMode);
      const mine = paymentCopy(testMode);
      for (const key of Object.keys(mine) as (keyof typeof mine)[]) expect(mine[key]).toBe(web[key]);
    }
  });

  it("only opens https Stripe pages", () => {
    for (const value of [
      "https://checkout.stripe.com/c/pay/cs_test_123",
      "http://checkout.stripe.com/x",
      "https://evil.example.com/checkout.stripe.com",
      "https://user:pass@checkout.stripe.com/x",
      "javascript:alert(1)",
      42,
      null,
    ]) {
      expect(safeStripeNavigationUrl(value)).toBe(webSecurity.safeStripeNavigationUrl(value));
    }
  });

  it("labels transactions for freelancers", () => {
    expect(transactionLabel("release")).toBe("Payment released");
    expect(transactionLabel("weird_type")).toBe("Weird type");
    expect(humanStatus("pending_funding")).toBe("Pending funding");
    const release = { transaction_type: "release", amount_minor: 10000, net_amount_minor: 9000, status: "succeeded" } as TransactionRow;
    const funding = { transaction_type: "funding", amount_minor: 10000, net_amount_minor: null, status: "succeeded" } as TransactionRow;
    expect(transactionDisplayMinor(release)).toBe(9000);
    expect(transactionDisplayMinor(funding)).toBe(10000);
    expect(statementEligible([release, funding, { ...release, status: "pending" }])).toEqual([release]);
  });

  it("summarises earnings and the GoSpark ledger", () => {
    const fmt = (minor: number, currency: string) => `${currency}${minor}`;
    expect(financialMetric(null, "released_minor", fmt)).toBe("Unavailable");
    expect(financialMetric([], "released_minor", fmt)).toBe("No activity");
    expect(
      financialMetric(
        [
          { currency: "USD", released_minor: 5, pending_minor: 1, fee_minor: 0, refunded_minor: 0, transaction_count: 1 },
          { currency: "NZD", released_minor: 7, pending_minor: 0, fee_minor: 0, refunded_minor: 0, transaction_count: 1 },
        ],
        "released_minor",
        fmt,
      ),
    ).toBe("USD5 · NZD7");
    expect(ledgerDelta(20)).toBe("+20");
    expect(ledgerDelta(-4)).toBe("-4");
    expect(ledgerEntryTitle({ description: null, type: "welcome_grant" })).toBe("welcome grant");
  });
});
