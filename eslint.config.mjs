import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      ".claude/**",
      "docs/**",
      "evals/results/**",
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // Existing codebase uses explicit `any` for Mastra/AI SDK dynamic parts
      // and raw Postgres rows — warn rather than fail so lint passes today
      // while flagging new/remaining `any` usage for incremental cleanup.
      "@typescript-eslint/no-explicit-any": "warn",
      // Existing data-fetching effects (scheduled for DeckProvider refactor in
      // Phase 2) trigger React 19's new set-state-in-effect rule — warn for now.
      "react-hooks/set-state-in-effect": "warn",
      // Scryfall card images and mana SVGs intentionally use <img> (external CDN, no Next Image optimization).
      "@next/next/no-img-element": "off",
    },
  },
];

export default config;
