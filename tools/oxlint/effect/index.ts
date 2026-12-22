import runtime from "../anti-slop/vendor/effect-oxlint/index.ts";
import { eslintCompatPlugin } from "@oxlint/plugins";
import noUnusedInternal from "./no-unused-internal.ts";

const internal = eslintCompatPlugin({
  meta: { name: "effect" },
  rules: { "no-unused-internal": noUnusedInternal },
});

export default { ...internal, rules: { ...internal.rules, ...runtime.rules } };
