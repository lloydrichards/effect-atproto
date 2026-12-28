// https://atproto.com/specs/repository#repository-paths
import { BunServices } from "@effect/platform-bun";
import {
  Effect,
  Predicate,
  Record,
  Result,
  Schema,
  Sink,
  Stdio,
  String as Text,
} from "effect";
import { Command } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { expect, it, vi } from "vitest";
import { explorer } from "../Explorer";

const handle = "alice.example.org";
const did = "did:plc:abcdefghijklmnopqrstuvwx";
const origin = "https://pds.example.org";
const collection = "org.example.note";
const summary = { handle, did, origin, collections: [collection] };

const document = {
  id: did,
  alsoKnownAs: [`at://${handle}`],
  service: [
    {
      id: "#atproto_pds",
      type: "AtprotoPersonalDataServer",
      serviceEndpoint: origin,
    },
  ],
};

const first = {
  uri: `at://${did}/${collection}/one`,
  cid: "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu",
  value: { $type: collection, text: "hello" },
};

const second = { ...first, uri: `at://${did}/${collection}/two` };

const run = Effect.fnUntraced(function* (
  args: Array<string>,
  ...pages: Array<Response>
) {
  const fetch = vi
    .fn<typeof FetchHttpClient.Fetch.Service>()
    .mockResolvedValueOnce(new Response(did))
    .mockResolvedValueOnce(Response.json(document))
    .mockResolvedValueOnce(
      Response.json({
        handle,
        did,
        collections: [collection],
        handleIsCorrect: true,
        didDoc: document,
      }),
    );

  for (const page of pages) fetch.mockResolvedValueOnce(page);

  const stdio = yield* Stdio.Stdio;
  let stdout = "";

  const result = yield* Command.runWith(explorer, {
    version: "dev",
    renderErrors: false,
  })(args).pipe(
    Effect.provideService(Stdio.Stdio, {
      ...stdio,
      stdout: () =>
        Sink.forEach((chunk) =>
          Effect.sync(() => {
            stdout += Predicate.isString(chunk)
              ? chunk
              : new TextDecoder().decode(chunk);
          }),
        ),
    }),
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.result,
  );

  const decodeLine = Schema.decodeEffect(
    Schema.fromJsonString(Schema.JsonObject),
  );

  const lines = yield* Effect.forEach(
    Text.split(stdout, "\n").slice(0, -1),
    (line) => decodeLine(line),
  );

  expect(Text.endsWith(stdout, "\n")).toBe(true);

  return { result, lines, calls: fetch.mock.calls };
});

it("prints the resolved repository without fetching records", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { result, lines, calls } = yield* run([handle]);
      expect(result).toEqual(Result.succeed(undefined));
      expect(lines).toEqual([summary]);
      expect(calls).toHaveLength(3);
    }).pipe(Effect.provide([BunServices.layer, FetchHttpClient.layer])),
  ));

it("follows a cursor and stops at the requested total", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { result, lines, calls } = yield* run(
        [handle, collection, "--limit", "2"],
        Response.json({ records: [first], cursor: "next" }),
        Response.json({ records: [second, first], cursor: "unused" }),
      );

      expect(result).toEqual(Result.succeed(undefined));
      expect(lines).toEqual([first, second]);
      expect(calls).toHaveLength(5);
      const url = new URL(new Request(calls[4]?.[0] ?? "").url);
      expect(url.origin).toBe(origin);
      expect(Record.fromEntries(url.searchParams)).toEqual({
        repo: did,
        collection,
        limit: "2",
        cursor: "next",
      });
    }).pipe(Effect.provide([BunServices.layer, FetchHttpClient.layer])),
  ));

it.for([
  [
    "foreign DID",
    Response.json({
      records: [{ ...second, uri: `at://did:example:bob/${collection}/two` }],
    }),
    "outside the requested",
  ],
  [
    "different collection",
    Response.json({
      records: [{ ...second, uri: `at://${did}/org.example.other/two` }],
    }),
    "outside the requested",
  ],
  [
    "repeated cursor",
    Response.json({ records: [second], cursor: "next" }),
    "repeated a cursor",
  ],
  [
    "failed page",
    Response.json({ error: "Unavailable" }, { status: 503 }),
    "PDS HTTP 503",
  ],
] as const)(
  "keeps only earlier lines on a second page error (%s)",
  ([, page, message]) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { result, lines, calls } = yield* run(
          [handle, collection],
          Response.json({ records: [first], cursor: "next" }),
          page,
        );

        expect(Result.isFailure(result) && result.failure.message).toContain(
          message,
        );
        expect(lines).toEqual([first]);
        expect(calls).toHaveLength(5);
      }).pipe(Effect.provide([BunServices.layer, FetchHttpClient.layer])),
    ),
);
