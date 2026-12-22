import { signingKeypair } from "./signing.js";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { BunHttpServer } from "@effect/platform-bun";
import { Context, Effect, Layer, Redacted, String as Text } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { localSession } from "../../../pds/src/pds/LocalSession.js";
import { PdsRepository } from "../../../pds/src/pds/Repository.js";
import { PdsRoutes } from "../../../pds/src/pds/Routes.js";

export function launch<A, E, R>(routes: Layer.Layer<A, E, R>, port = 0) {
  return Layer.build(
    HttpRouter.serve(routes, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(BunHttpServer.layer({ hostname: "127.0.0.1", port })),
    ),
  ).pipe(
    Effect.map((context) =>
      HttpServer.formatAddress(
        Context.get(context, HttpServer.HttpServer).address,
      ),
    ),
  );
}

const token = Text.repeat("c", 64);

export const authorized = Effect.provideService(FetchHttpClient.RequestInit, {
  headers: { authorization: `Bearer ${token}` },
});

export const startPds = Effect.fn("Test.startPds")(function* (
  directory: string,
  label: "a" | "b",
) {
  const did = `did:plc:${Text.repeat(label, 24)}` as const;
  const key = yield* signingKeypair;

  const repo = PdsRepository.layer({ did, key }).pipe(
    Layer.provide(
      SqliteClient.layer({ filename: `${directory}/pds-${label}.sqlite` }),
    ),
  );

  const origin = yield* launch(
    PdsRoutes.pipe(
      Layer.provide([repo, localSession(did, Redacted.make(token))]),
    ),
  );

  return { origin, did, signingKey: key.did() };
});
