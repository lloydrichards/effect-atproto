// Run in the temporary package consumer created by scripts/check-package.sh.
import { Effect, Record as Rec, Schema } from "effect";
import { generate } from "../../../scripts/lexicon/Generate.ts";
import examples from "./examples.json" with { type: "json" };

const stringify = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

await Effect.runPromise(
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

        yield* Effect.tryPromise({
          try: () => Bun.write(path, emitted),
          catch: (cause) => ({ path, cause }),
        });
      }),
    { discard: true },
  ),
);
