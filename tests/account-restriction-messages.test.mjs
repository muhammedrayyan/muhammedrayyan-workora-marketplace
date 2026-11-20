import assert from "node:assert/strict";
import test from "node:test";

import { safeContractError } from "../public/goworkora/features/contracts/workflow.js";
import { safeMarketplaceError } from "../public/goworkora/features/jobs/workflow.js";
import { safeMessagingError } from "../public/goworkora/features/messaging/workflow.js";
import { safePaymentError } from "../public/goworkora/features/payments/workflow.js";
import { safeTalentError } from "../public/goworkora/features/talent/workflow.js";
import { ACCOUNT_RESTRICTED_MESSAGE } from "../public/goworkora/shared/account-restriction.js";

test("an administrator restriction is explained instead of a generic failure", () => {
  const error = { code: "42501", message: "This account action is currently restricted" };
  for (const mapper of [safeMarketplaceError, safeContractError, safeMessagingError, safePaymentError, safeTalentError]) {
    assert.equal(mapper(error), ACCOUNT_RESTRICTED_MESSAGE, mapper.name);
  }
  assert.notEqual(safeMarketplaceError({ message: "permission denied for table jobs" }), ACCOUNT_RESTRICTED_MESSAGE);
});
