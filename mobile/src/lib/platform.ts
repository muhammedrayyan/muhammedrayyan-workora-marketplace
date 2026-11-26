import { Platform } from "react-native";

export const isIOS = Platform.OS === "ios";
export const isAndroid = Platform.OS === "android";

/**
 * Owner decision: GoSparks (digital credits) cannot be bought inside the iOS
 * app — the purchase screens, prices and "Buy" buttons are hidden there.
 * Android keeps the same Stripe checkout as the website. Every purchase entry
 * point in later phases must check this helper, never Platform.OS directly.
 */
export function canPurchaseDigitalCredits(os: string = Platform.OS): boolean {
  return os !== "ios";
}
