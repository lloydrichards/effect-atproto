import { effectNative, recommended, strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";
import ratchet from "./tools/oxlint/ratchet.ts";
import rules from "./tools/oxlint.rules.ts";
import antiSlop from "./tools/oxlint/anti-slop.ts";

export default defineConfig({
  extends: [recommended, effectNative, strict, antiSlop, ratchet, rules],
  jsPlugins: [
    {
      name: "landmines",
      specifier: "./tools/oxlint/anti-slop/vendor/landmines/index.ts",
    },
    {
      name: "ai-guard",
      specifier: "./tools/oxlint/anti-slop/vendor/ai-guard/index.ts",
    },
    {
      name: "enfect",
      specifier: "./tools/oxlint/anti-slop/vendor/enfect/index.ts",
    },

    { name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
    {
      name: "anti-slop-effect",
      specifier: "./tools/oxlint/anti-slop/effect/index.ts",
    },
    {
      name: "anti-slop-martinfowler",
      specifier: "./tools/oxlint/anti-slop/martinfowler/index.ts",
    },
    {
      name: "anti-slop-xstate",
      specifier: "./tools/oxlint/anti-slop/xstate/index.ts",
    },
    {
      name: "workspace",
      specifier: "./tools/oxlint/internal-exports.ts",
    },
    { name: "effect", specifier: "./tools/oxlint/effect/index.ts" },
  ],
  ignorePatterns: [
    ".agents/skills/impeccable/**",
    ".references/**",
    "**/dist/**",
    "**/build/**",
    "**/coverage/**",
    "tools/oxlint/anti-slop/**",
    "tools/oxlint/fixtures/**",
    "tools/oxlint/effect/no-unused-internal.ts",
  ],
});
