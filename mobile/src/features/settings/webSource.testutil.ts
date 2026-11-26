// Test-only helper: reads a website source file as text, for parity tests on
// web modules that cannot be imported directly (they import siblings with
// cache-busting query strings). The app tsconfig has no Node types, so the two
// Node globals used here are declared locally.

declare const require: (name: string) => unknown;
declare const __dirname: string;

const fs = require("fs") as { readFileSync(path: string, encoding: "utf8"): string };
const path = require("path") as { join(...parts: string[]): string };

/** `relative` is relative to the repository's public/goworkora folder, e.g. "pages/account-pages.js". */
export function readWebSource(relative: string): string {
  return fs.readFileSync(path.join(__dirname, "../../../../public/goworkora", relative), "utf8");
}
