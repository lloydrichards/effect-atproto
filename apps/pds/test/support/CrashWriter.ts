import { BunRuntime } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Config, Console, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { PostCollection } from "../../src/pds/Contract.js";
import { PdsHost } from "../../src/pds/Repository.js";
import { crashAccounts, crashKey } from "./crashAccounts.js";

const host = PdsHost.layer(crashAccounts).pipe(
  Layer.provideMerge(
    Layer.unwrap(
      Config.String("CRASH_DATABASE").pipe(
        Effect.map((filename) => SqliteClient.layer({ filename })),
      ),
    ),
  ),
);

const write = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pds = yield* PdsHost;
  const repo = yield* Effect.fromOption(pds.resolve(crashAccounts[0].did));
  const phase = yield* Config.String("CRASH_PHASE");

  // Hold the outer transaction open after the repository's savepoint.
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* repo.put(
        {
          $type: PostCollection,
          text: "updated",
          createdAt: "2026-12-17T00:00:00.000Z",
        },
        { rkey: crashKey },
      );

      if (phase === "before") {
        yield* Console.log("before");

        return yield* Effect.never;
      }

      return undefined;
    }),
  );

  yield* Console.log("after");

  return yield* Effect.never;
});

BunRuntime.runMain(write.pipe(Effect.provide(host)));
