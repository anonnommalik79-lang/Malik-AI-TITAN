import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// Lucide is upstream UMD, not first-party source. Validate the exact pinned bytes
// and its JavaScript syntax without asking the TypeScript parser to walk the minified AST.
const lucideBundle = "public/work-preview/lucide-react-0.564.0.min.js";
const lucideBytes = readFileSync(new URL(lucideBundle, import.meta.url));
const lucideSha256 = "19538ec766c2c4000bdbd2493c13f15aeebed114a1d53c764621e0f39a3f06d1";
if (createHash("sha256").update(lucideBytes).digest("hex") !== lucideSha256) {
  throw new Error(`Work preview vendor integrity check failed: ${lucideBundle}`);
}
new Script(lucideBytes.toString("utf8"), { filename: lucideBundle });

export default [
  {
    ignores: [
      ".next/**",
      ".chrome*/**",
      ".vercel/**",
      ".video-venv/**",
      ".malik-motion/**",
      "node_modules/**",
      "out/**",
      "coverage/**",
      // Pinned third-party production bundles are not first-party lint targets.
      "public/work-preview/react-18.3.1.production.min.js",
      "public/work-preview/react-dom-18.3.1.production.min.js",
      lucideBundle,
      "*.config.*.backup-*",
      "**/*.backup-*",
      "**/*.bak",
      "**/backup-disabled-*/**",
      "**/*.png",
      "**/*.jpg",
      "**/*.jpeg",
      "**/*.webp",
      "**/*.gif",
      "**/*.svg",
      "**/*.ico",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "no-unused-vars": "off",
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "prefer-const": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/static-components": "warn",
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "warn",
    },
  },
];
