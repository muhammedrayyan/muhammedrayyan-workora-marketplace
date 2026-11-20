import { readFile } from "node:fs/promises";

// The CSP forbids inline scripts, so index.html loads its boot scripts and the
// application module from external files. Tests that inspect "the shell" read
// index.html followed by every same-origin script it loads directly.
const localScript = /<script\b[^>]*\bsrc="\.\/([^"?#]+\.js)(?:\?[^"]*)?"/g;

export async function readShellSource(root = "../public/goworkora/") {
  const rootUrl = new URL(root, import.meta.url);
  const html = await readFile(new URL("index.html", rootUrl), "utf8");
  const scripts = await Promise.all(
    [...html.matchAll(localScript)].map(([, path]) =>
      readFile(new URL(path, rootUrl), "utf8"),
    ),
  );
  return [html, ...scripts].join("\n");
}
