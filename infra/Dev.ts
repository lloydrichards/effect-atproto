import { Secp256k1Keypair } from "@atproto/crypto";
import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import { Array as Arr, Data, Effect, FileSystem } from "effect";
import { randomBytesUnsafe } from "effect/crypto/SecureRandom";

const config = ".alchemy/local.env";

class KeyGenerationFailed extends Data.TaggedError("KeyGenerationFailed")<{
  readonly cause: unknown;
}> {}

const credentials = Effect.fnUntraced(function* (name: string) {
  const bytes = yield* Effect.tryPromise({
    try: () =>
      Secp256k1Keypair.create({ exportable: true }).then((key) => key.export()),
    catch: (cause) => new KeyGenerationFailed({ cause }),
  });

  const key = Buffer.from(bytes).toString("hex");
  const password = Buffer.from(randomBytesUnsafe(16)).toString("hex");

  return `PDS_${name}_SIGNING_KEY=${key}\nPDS_${name}_PASSWORD=${password}\n`;
});

const initialize = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(".alchemy", { recursive: true, mode: 0o700 });

  if (yield* fs.exists(config)) return;

  const lines = yield* Effect.forEach(["A", "B"], credentials);

  // Two simultaneous launches may both see a missing file. Only one can create it.
  yield* fs
    .writeFileString(config, Arr.join(lines, ""), { mode: 0o600, flag: "wx" })
    .pipe(
      Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.void),
    );
});

function launch() {
  const child = Bun.spawn(
    [
      "bun",
      `--env-file=${config}`,
      "node_modules/alchemy/bin/cli.js",
      "dev",
      ...process.argv.slice(2),
    ],
    {
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    },
  );

  // Bun maps signal exits to 128 + signal number only on child.exited.
  void child.exited.then((status) => {
    process.exitCode = status;
  });

  process.once("SIGINT", () => child.kill("SIGINT"));

  process.once("SIGTERM", () => child.kill("SIGTERM"));
}

BunRuntime.runMain(
  initialize.pipe(Effect.map(launch), Effect.provide(BunFileSystem.layer)),
);
