export type RouteSearchParams = Record<
  string,
  string | string[] | undefined
>;

const GOWORKORA_ENTRY_PATH = "/goworkora/index.html";

function serializeSearchParams(searchParams: RouteSearchParams): string {
  const serialized = new URLSearchParams();

  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "string") {
      serialized.append(key, value);
      continue;
    }

    if (Array.isArray(value)) {
      for (const entry of value) {
        serialized.append(key, entry);
      }
    }
  }

  return serialized.toString();
}

// The static shell loads its boot scripts before it can correct <base>, so
// under this wrapper they are requested from /boot/ instead of
// /goworkora/boot/. Send those requests to the real files.
const BOOT_SCRIPT = /^\/boot\/[a-z0-9-]+\.js$/;

export function goworkoraWrapperDestination(
  pathname: string,
  searchParams: RouteSearchParams = {},
): string {
  const normalizedPathname = pathname.startsWith("/")
    ? pathname
    : `/${pathname}`;
  const query = serializeSearchParams(searchParams);
  if (BOOT_SCRIPT.test(normalizedPathname)) {
    return `/goworkora${normalizedPathname}${query ? `?${query}` : ""}`;
  }
  const canonicalRoute = `${normalizedPathname}${query ? `?${query}` : ""}`;

  return `${GOWORKORA_ENTRY_PATH}?__goworkora_route=${encodeURIComponent(canonicalRoute)}`;
}
