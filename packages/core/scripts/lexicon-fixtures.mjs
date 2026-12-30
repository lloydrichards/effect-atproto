// Run in the temporary package consumer created by packages/effect-atproto/scripts/check-package.sh.
import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import { Effect, FileSystem, Record as Rec, Schema } from "effect";
import { generate } from "./lexicon/Generate.ts";
import examples from "../test/fixtures/lexicons/examples.json" with { type: "json" };

const stringify = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

BunRuntime.runMain(
  Effect.forEach(
    Rec.toEntries(examples),
    ([name, documents]) =>
      Effect.gen(function* () {
        const source = Effect.forEach(documents, (doc) =>
          Effect.map(stringify(doc), (contents) => ({
            name: doc.id + ".json",
            contents,
          })),
        );

        const emitted = yield* Effect.flatMap(source, generate);
        const path = "generated/" + name + ".ts";

        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(path, emitted);
      }),
    { discard: true },
  ).pipe(Effect.provide(BunFileSystem.layer)),
);
