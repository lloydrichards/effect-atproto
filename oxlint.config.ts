import { effectNative, recommended, strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";
import rules from "./tools/oxlint.rules";

export default defineConfig({
  extends: [recommended, effectNative, strict, rules],
  ignorePatterns: [
    ".references/**",
    "**/dist/**",
    "**/build/**",
    "**/coverage/**",
  ],
});
