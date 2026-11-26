import * as WebBrowser from "expo-web-browser";

import { env } from "@/config/env";

/** Absolute website URL for a site path such as "/app/onboarding". */
export function websiteUrl(path = "/"): string {
  const base = env.websiteUrl.replace(/\/+$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}

/** Opens a website page in the in-app browser (SFSafariViewController / Custom Tabs). */
export async function openWebsite(path = "/") {
  await WebBrowser.openBrowserAsync(websiteUrl(path), {
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
  });
}
