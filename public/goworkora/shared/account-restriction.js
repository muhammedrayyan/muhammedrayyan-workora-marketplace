// Database guards raise "This account action is currently restricted" when an administrator
// has placed a scoped restriction on the account. Every feature shows the same clear message.
export const ACCOUNT_RESTRICTED_MESSAGE = "Your account is restricted from this action right now. Contact GoWorkora support if you think this is a mistake.";

export function isAccountRestrictionError(message) {
  return /account action is currently restricted|account is (?:currently )?restricted|account_restricted/i.test(String(message ?? ""));
}
