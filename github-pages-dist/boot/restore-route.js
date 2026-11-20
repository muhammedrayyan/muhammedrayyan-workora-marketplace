// GitHub Pages serves 404.html for every unknown path. Send the visitor to the
// app shell with the requested route preserved in workora_redirect.
(() => {
  const segments = location.pathname.split("/").filter(Boolean);
  // The deploy step writes the configured base path into <base>.
  const configuredBase = document.querySelector("#goworkora-base")?.getAttribute("href") || "/";
  const basePath = configuredBase !== "/"
    ? configuredBase
    : location.hostname.endsWith(".github.io") && segments.length
      ? `/${segments[0]}/`
      : "/";
  const requestedPath = location.pathname.startsWith(basePath)
    ? location.pathname.slice(basePath.length)
    : location.pathname.replace(/^\/+/, "");
  const target = new URL(basePath, location.origin);

  for (const [name, value] of new URLSearchParams(location.search)) {
    target.searchParams.append(name, value);
  }
  if (requestedPath) target.searchParams.set("workora_redirect", requestedPath);
  target.hash = location.hash;
  location.replace(target.href);
})();
