// Run in the temporary package consumer created by scripts/check-package.sh.
import { Effect, Record as Rec, Schema } from "effect";
import { generate } from "../../../scripts/lexicon/Generate.ts";
import examples from "./examples.json" with { type: "json" };

const stringify = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

for (const [name, documents] of Rec.toEntries(examples)) {
  const source = Effect.forEach(documents, (doc) =>
    Effect.map(stringify(doc), (contents) => ({
      name: doc.id + ".json",
      contents,
    })),
  );

  const emitted = await Effect.runPromise(Effect.flatMap(source, generate));
  await Bun.write("generated/" + name + ".ts", emitted);
}
