import { defineConfig } from "oxlint";
import main from "./oxlint.config.ts";
import { candidates } from "./tools/oxlint/ratchet.ts";

// Only the inventory and diagnostic fixture runners load this config.
export default defineConfig({
  ...main,
  rules: candidates,
});
