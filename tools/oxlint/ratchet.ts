import { Array as Arr, Record as Rec } from "effect";
import { defineConfig } from "oxlint";

// Source and tests advance independently. Each path belongs to one area.
export const areas = {
  root: ["alchemy.run.ts", "oxlint*.ts", "vite.config.ts", "vitest.config.ts"],
  infra: ["infra/**"],
  examples: ["examples/**"],
  docs: ["apps/docs/**"],
  tools: ["tools/**"],
  interop: ["test/**"],
  domain: ["packages/domain/**"],
  sdk: ["packages/core/src/**", "packages/bsky/src/**"],
  "sdk-test": ["packages/core/test/**", "packages/bsky/test/**"],
  "sdk-tools": ["packages/core/scripts/**"],
  appview: ["apps/appview/src/**", "apps/appview/*.*"],
  "appview-test": ["apps/appview/test/**"],
  client: ["apps/client/src/**", "apps/client/*.*"],
  "client-test": ["apps/client/test/**"],
  pds: ["apps/pds/src/**", "apps/pds/*.*"],
  "pds-test": ["apps/pds/test/**"],
  relay: ["apps/relay/src/**", "apps/relay/*.*"],
  "relay-test": ["apps/relay/test/**"],
} as const;

type Area = keyof typeof areas;

type Coverage = Record<string, "all" | ReadonlyArray<Area>>;

// Existing rules run everywhere. New rules can list clean areas during rollout.
// prettier-ignore
export const coverage = {
  "effecttsgo/sql-tagged-row-type-to-sql-schema": "all",
  "effecttsgo/effect-do-notation": "all",
  "effecttsgo/for-loop-push-to-for-each": "all",
  "effecttsgo/nested-effect-gen-yield": "all",
  "effecttsgo/prefer-schema-type-property": "all",
  "effecttsgo/provide-merge-all-to-array": "all",
  "effecttsgo/service-not-as-class": "all",
  "effect/noAliasTestLayer": "all",
  "effect/noEagerAcquire": "all",
  "effect/noManagedRuntimeInEffect": "all",
  "effect/noPerCallCacheConstruction": "all",
  "effect/noPointFreeLog": "all",
  "effect/noRunCollectOnUnboundedStream": "all",
  "effect/noSilentCatchAll": "all",
  "effect/noUnboundedConcurrency": "all",
  "effect/requireSuppressionReason": "all",
  "effect/requireForceKillAfter": "all",
  "effect/noLocaleCompare": "all",
  "effect/noDynamicImports": "all",
  "enfect/effect-promise-vs-trypromise": "all",
  "enfect/prefer-redacted-config": "all",
  "enfect/avoid-option-getorthrow": "all",
  "enfect/effect-run-in-body": "all",
  "enfect/no-cause-in-http-response": "all",
  "enfect/no-effect-ignore-then-as": "all",
  "enfect/avoid-expect-in-if": "all",
  "enfect/yield-in-for-loop": "all",
  "enfect/prefer-duration-constructors": "all",
  "enfect/avoid-mutable-state": "all",
  "enfect/prefer-option-over-null": "all",
  "ai-guard/no-placeholder-implementation": "all",
  "ai-guard/no-test-env-branch": "all",
  "ai-guard/no-tautological-assertion": "all",
  "ai-guard/no-assertionless-test": "all",
  "ai-guard/no-undeclared-import": "all",
  "ai-guard/no-silent-fallback": "all",
  "landmines/strict-msw": "all",
  "landmines/no-fixed-sleep": "all",
  "landmines/no-unsignaled-poll": "all",
  "landmines/no-flake-masking": "all",

  "anti-slop/max-ternary-depth": "all",
  "anti-slop/no-conditional-spread": "all",
  "anti-slop/no-dev-env-branch": "all",
  "anti-slop/no-disabled-type-assertion-rules": "all",
  "anti-slop/no-instanceof": "all",
  "anti-slop/no-reprovide-ambient-service": "all",
  "anti-slop-effect/no-constant-retry-filter": "all",
  "anti-slop-effect/no-input-sized-concurrency": "all",
  "anti-slop-effect/prefer-byte-size": "all",
  "anti-slop-effect/no-manual-tagged-type": "all",
  "anti-slop-effect/no-ordie-in-service-construction": "all",
  "anti-slop-effect/no-service-parameters": "all",
  "anti-slop-effect/no-static-effect-service-forwarders": "all",
  "anti-slop-effect/no-test-code-in-src": "all",
  "anti-slop-effect/no-trivial-helper": "all",
  "anti-slop-effect/no-unbounded-retry": "all",
  "anti-slop-effect/prefer-tagged-error-handling": "all",
  "anti-slop-effect/prefer-yield-service": "all",
  "anti-slop-effect/require-cause-when-narrowing": "all",
  "anti-slop-effect/require-operation-span": "all",
  "anti-slop-effect/require-service-make-layer": "all",
  "anti-slop-effect/no-redacted-telemetry": "all",
  "anti-slop-effect/no-detached-fiber": "all",
  "anti-slop-effect/no-unbounded-buffer": "all",
  "anti-slop-effect/no-network-in-transaction": "all",
  "anti-slop-effect/stream-large-files": "all",
  "anti-slop-martinfowler/global-data": "all",
  "anti-slop-martinfowler/long-function": "all",
  "anti-slop-martinfowler/long-parameter-list": "all",
  "anti-slop-martinfowler/loops": "all",
  "anti-slop-martinfowler/message-chains": "all",
  "anti-slop-martinfowler/mutable-data": "all",
  "anti-slop-martinfowler/mysterious-name": "all",
  "anti-slop-martinfowler/repeated-switches": "all",
  "anti-slop-xstate/no-direct-xstate-create-machine": "all",
  "anti-slop-xstate/no-direct-xstate-use-selector": "all",
  "anti-slop-xstate/no-multiple-xstate-hooks": "all",
  "anti-slop-xstate/no-single-use-xstate-actions": "all",
  "anti-slop-xstate/no-single-use-xstate-guards": "all",
  "anti-slop-xstate/require-xstate-event-satisfies": "all",
} satisfies Coverage;

function ratchet(scopes: Coverage) {
  return defineConfig({
    rules: Rec.map(scopes, (scope) =>
      scope === "all" ? "error" : ["error", { mode: "changed" }],
    ),
    overrides: Arr.flatMap(Rec.toEntries(scopes), ([id, scope]) =>
      scope === "all"
        ? []
        : [
            {
              files: Arr.flatMap(scope, (area) => areas[area]),
              rules: { [id]: "error" as const },
            },
          ],
    ),
  });
}

export default ratchet(coverage);

// Collect evidence without changing ordinary lint or the enforcement manifest.
export const candidates = {
  "effecttsgo/type-union-to-schema-union": "warn",
  "anti-slop-effect/review-retry-filter": "warn",
} as const;

export const auditCoverage = {
  ...coverage,
  ...candidates,
  "anti-slop-effect/prefer-effect-match": "all",
  "anti-slop-effect/no-manual-tagged-union": "all",
};
