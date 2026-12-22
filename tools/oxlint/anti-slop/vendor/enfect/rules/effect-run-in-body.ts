import type { CreateRule } from "@oxlint/plugins";
import { Rule } from "../../effect-oxlint/runtime/index.ts";

const rule: CreateRule = Rule.banMember(
  "Effect",
  [
    "runFork",
    "runForkWith",
    "runCallbackWith",
    "runCallback",
    "runPromise",
    "runPromiseWith",
    "runPromiseExit",
    "runPromiseExitWith",
    "runSync",
    "runSyncWith",
    "runSyncExit",
    "runSyncExitWith",
  ],
  {
    message:
      "Return an Effect from library or domain code. Run it at an entry point or in a test harness. (EF-21)",
  },
);

// The test harness starts the runtime. boundary/interop still rejects nested runners.
export default {
  ...rule,
  create(context) {
    return /\.test\.[cm]?[jt]sx?$/u.test(context.filename) ? {} : rule.create(context);
  },
} satisfies CreateRule;
