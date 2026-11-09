// GoWorkora first-party analytics.
//
// Privacy rules (see supabase/migrations/20261109120000_first_party_analytics.sql):
// - No cookies and no browser storage: the session id lives in memory only and
//   resets on every full page load.
// - No IP, user id, email, full URL or query string is sent. Routes are sent as
//   route patterns such as /app/contracts/:contractId.
// - Do Not Track, Global Privacy Control and automated browsers are not tracked.
// - Only the production environment records events; failures are silent.
(() => {
  "use strict";

  const EVENTS = new Set(["page_view", "auth_code_requested", "auth_completed"]);
  const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign"];
  const config = globalThis.WORKORA_CONFIG || {};
  const navigatorRef = globalThis.navigator || {};

  const optedOut =
    navigatorRef.doNotTrack === "1" ||
    globalThis.doNotTrack === "1" ||
    navigatorRef.globalPrivacyControl === true ||
    navigatorRef.webdriver === true;

  const endpoint = typeof config.supabaseUrl === "string" && /^https:\/\//.test(config.supabaseUrl)
    ? `${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/record_analytics_event`
    : "";
  const apiKey = typeof config.supabasePublishableKey === "string" ? config.supabasePublishableKey : "";
  const enabled = Boolean(endpoint && apiKey) && config.environment === "production" && !optedOut &&
    typeof globalThis.fetch === "function" && typeof globalThis.crypto?.randomUUID === "function";

  const sessionId = enabled ? globalThis.crypto.randomUUID() : "";
  let firstView = true;
  let lastRoute = "";
  let lastRouteAt = 0;

  function device() {
    const width = Math.min(globalThis.innerWidth || 1280, globalThis.screen?.width || 1280);
    if (width < 768) return "mobile";
    if (width < 1024) return "tablet";
    return "desktop";
  }

  function safeRoute(route) {
    const value = String(route || "").trim();
    if (value === "(not-found)") return value;
    return /^\/[A-Za-z0-9/:_-]*$/.test(value) && value.length <= 120 ? value : "";
  }

  function externalReferrerHost() {
    try {
      if (!document.referrer) return null;
      const host = new URL(document.referrer).hostname.toLowerCase();
      return host && host !== location.hostname.toLowerCase() ? host.slice(0, 253) : null;
    } catch {
      return null;
    }
  }

  function campaign() {
    const params = new URLSearchParams(location.search);
    return Object.fromEntries(UTM_KEYS.map((key) => [key, (params.get(key) || "").trim().slice(0, 100) || null]));
  }

  function send(eventName, route, signedIn) {
    if (!enabled || !EVENTS.has(eventName)) return;
    const cleanRoute = safeRoute(route);
    if (!cleanRoute) return;
    const utm = firstView ? campaign() : { utm_source: null, utm_medium: null, utm_campaign: null };
    const body = {
      p_event_name: eventName,
      p_route: cleanRoute,
      p_session_id: sessionId,
      p_device: device(),
      p_signed_in: Boolean(signedIn),
      p_referrer_host: firstView ? externalReferrerHost() : null,
      p_utm_source: utm.utm_source,
      p_utm_medium: utm.utm_medium,
      p_utm_campaign: utm.utm_campaign,
    };
    firstView = false;
    try {
      void globalThis.fetch(endpoint, {
        method: "POST",
        keepalive: true,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }).catch(() => {});
    } catch {
      // Analytics must never interrupt the product.
    }
  }

  function page(route, options = {}) {
    const cleanRoute = safeRoute(route);
    const now = Date.now();
    if (!cleanRoute || (cleanRoute === lastRoute && now - lastRouteAt < 1500)) return;
    lastRoute = cleanRoute;
    lastRouteAt = now;
    send("page_view", cleanRoute, options.signedIn);
  }

  function track(eventName, options = {}) {
    send(eventName, options.route || lastRoute || "/", options.signedIn);
  }

  globalThis.goworkoraAnalytics = Object.freeze({ page, track, enabled });
})();
