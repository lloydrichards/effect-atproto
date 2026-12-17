import { Array as Arr, Effect, pipe, Schema, String as Text } from "effect";

// oxlint-disable-next-line effecttsgo/async-function -- This is a Bun build entry point for the standalone reports.
export async function buildWalkthrough(
  directory: URL,
  slug: string,
  files: ReadonlyArray<string>,
) {
  const here = (name: string) => new URL(name, directory);
  const [html, sources, bundle, license] = await Promise.all([
    Bun.file(here("report.html")).text(),
    Promise.all(Arr.map(files, (file) => Bun.file(here(file)).text())),
    Bun.build({
      entrypoints: [here("walkthrough.ts").pathname],
      target: "browser",
      format: "esm",
      minify: true,
    }),
    Bun.file(new URL("../node_modules/effect/LICENSE", import.meta.url)).text(),
  ]);

  const script = bundle.outputs[0];
  if (!script) throw new Error("The report script did not build.");
  const scriptBody = Text.replaceAll(
    await script.text(),
    /<\/script/gi,
    "<\\/script",
  );
  const examples = Arr.map(sources, (code) =>
    pipe(
      Text.split(code, "\n"),
      Arr.filter((line) => !Text.includes(line, "oxlint-disable")),
      Arr.join("\n"),
    ),
  );
  const sourceData = Text.replaceAll(
    await Effect.runPromise(
      Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(
        examples,
      ),
    ),
    "<",
    "\\u003c",
  );
  const report = pipe(
    html,
    Text.split("<!--source-data-->"),
    Arr.join(sourceData),
    Text.split("<!--report-script-->"),
    Arr.join(scriptBody),
    Text.concat(`\n<!-- Bundled Effect license\n${license}\n-->\n`),
  );
  const destination = here(`dist/${slug}.html`);
  await Bun.write(destination, report);
  await Bun.write(Bun.stdout, `${destination.pathname}\n`);
}
