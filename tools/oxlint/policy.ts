import { defineConfig } from "oxlint";

// Run separately while existing uses are being removed. Keep new code clean.
export default defineConfig({
  categories: { correctness: "off" },
  plugins: ["eslint", "typescript"],
  ignorePatterns: ["**/dist/**", "**/build/**", "**/coverage/**"],
  rules: {
    "eslint/no-restricted-globals": [
      "error",
      {
        checkGlobalObject: true,
        globals: [
          "Error",
          "TypeError",
          "RangeError",
          "SyntaxError",
          "AggregateError",
          "EvalError",
          "ReferenceError",
          "URIError",
          "DOMException",
          "Promise",
          "globalThis",
          "window",
          "document",
          "self",
          "location",
          "navigator",
          "localStorage",
          "sessionStorage",
          "process",
          "Bun",
          "fetch",
          "WebSocket",
          "crypto",
          "Buffer",
          "performance",
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
        ],
      },
    ],
    "typescript/no-restricted-types": [
      "error",
      { types: { Promise: "Return an Effect from workspace operations." } },
    ],
  },
});
