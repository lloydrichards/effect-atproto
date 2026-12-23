import { secp256k1 } from "@noble/curves/secp256k1.js";
import { Hex } from "effect/encoding";
import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import { Array as Arr, Effect, FileSystem } from "effect";
import { randomBytesUnsafe } from "effect/crypto/SecureRandom";

const config = ".alchemy/local.env";

const credentials = (name: string) => {
  const key = Hex.encode(secp256k1.utils.randomSecretKey());
  const password = Hex.encode(randomBytesUnsafe(16));

  return `PDS_${name}_SIGNING_KEY=${key}\nPDS_${name}_PASSWORD=${password}\n`;
};

const initialize = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(".alchemy", { recursive: true, mode: 0o700 });

  if (yield* fs.exists(config)) return;

  const lines = Arr.map(["A", "B"], credentials);

  // Two simultaneous launches may both see a missing file. Only one can create it.
  yield* fs
    .writeFileString(config, Arr.join(lines, ""), { mode: 0o600, flag: "wx" })
    .pipe(
      Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.void),
    );
});

BunRuntime.runMain(initialize.pipe(Effect.provide(BunFileSystem.layer)));
