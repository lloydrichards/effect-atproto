import { eslintCompatPlugin } from "@oxlint/plugins";
import noUnusedInternal from "./no-unused-internal.ts";

export default eslintCompatPlugin({
  meta: { name: "effect" },
  rules: { "no-unused-internal": noUnusedInternal },
});
