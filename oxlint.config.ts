import { effectNative, recommended, strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";
import rules from "./tools/oxlint.rules.ts";
import antiSlop from "./tools/oxlint/anti-slop.ts";

export default defineConfig({
  extends: [recommended, effectNative, strict, antiSlop, rules],
  jsPlugins: [
    { name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
    {
      name: "anti-slop-effect",
      specifier: "./tools/oxlint/anti-slop/effect/index.ts",
    },
  ],
  ignorePatterns: [
    ".references/**",
    "**/dist/**",
    "**/build/**",
    "**/coverage/**",
    "tools/oxlint/anti-slop/**",
  ],
});
