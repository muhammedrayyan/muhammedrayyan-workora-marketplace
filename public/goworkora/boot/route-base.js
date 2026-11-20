(() => {
  const initialPath = window.location.pathname;
  const wrapperMarker = "/goworkora/index.html";
  const wrapperIndex = initialPath.indexOf(wrapperMarker);
  const repository = window.location.hostname.endsWith(".github.io")
    ? initialPath.split("/").filter(Boolean)[0]
    : "";
  // The deploy step writes the configured base path into <base>; it already
  // resolved this script, so honour it unless it is the unconfigured "/".
  const baseElement = document.querySelector("#goworkora-base");
  const configuredBase = baseElement.getAttribute("href") || "/";
  const assetBase = wrapperIndex >= 0
    ? `${initialPath.slice(0, wrapperIndex)}/goworkora/`
    : configuredBase !== "/"
      ? configuredBase
      : repository
        ? `/${repository}/`
        : "/";
  baseElement.href = assetBase;

  const route = new URLSearchParams(window.location.search).get("__goworkora_route");
  if (!route || !route.startsWith("/") || route.startsWith("//")) return;
  const destination = new URL(route, window.location.origin);
  if (destination.origin !== window.location.origin) return;
  window.history.replaceState(
    {},
    "",
    `${destination.pathname}${destination.search}${destination.hash}`,
  );
})();
