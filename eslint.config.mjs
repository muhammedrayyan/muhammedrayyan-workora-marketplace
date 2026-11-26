import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local-only CommonJS tooling for re-recording the product videos.
    "scripts/video-recording/**",
    // Native app (Expo) has its own ESLint, TypeScript and test setup in mobile/.
    "mobile/**",
    // Third-party bundles served as-is (see docs/production-readiness.md).
    "public/goworkora/vendor/**",
    "github-pages-dist/vendor/**",
  ]),
]);

export default eslintConfig;
