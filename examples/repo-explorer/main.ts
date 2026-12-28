import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Array, Effect } from "effect";
import { CliConfig, Command, GlobalFlag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { explorer } from "./Explorer";

const program = explorer.pipe(
  Command.run({ version: "dev" }),
  // Shell completions would register globally for Bun itself.
  Effect.provideService(CliConfig.CliConfig, {
    builtIns: Array.filter(
      GlobalFlag.BuiltIns,
      (flag) => flag !== GlobalFlag.Completions,
    ),
  }),
  Effect.provide([BunServices.layer, FetchHttpClient.layer]),
);

BunRuntime.runMain(program, { disableErrorReporting: true });
