import { defineConfig } from "oxlint";
import rules from "./tools/oxlint.rules";

export default defineConfig({
  extends: [rules],
});
