import { signingKeypair } from "./signing.js";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { BunHttpServer } from "@effect/platform-bun";
import {
  Context,
  Effect,
  flow,
  Layer,
  Logger,
  Redacted,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { localSession } from "../../../pds/src/pds/LocalSession.js";
import { PdsHost } from "../../../pds/src/pds/Repository.js";
import { PdsRoutes } from "../../../pds/src/pds/Routes.js";

const serverLayer = <A, E, R>(routes: Layer.Layer<A, E, R>, port = 0) =>
  HttpRouter.serve(routes, {
    disableLogger: true,
    disableListenLog: true,
  }).pipe(
    Layer.provideMerge(BunHttpServer.layer({ hostname: "127.0.0.1", port })),
  );

export const launch = flow(
  serverLayer,
  Layer.build,
  Effect.map(Context.get(HttpServer.HttpServer)),
  Effect.map((server) => HttpServer.formatAddress(server.address)),
);

export const withTestLog = (logger: Logger.Logger<unknown, void>) =>
  Effect.provide(Logger.layer([logger]));

export const withSqlite = (filename: string) =>
  Effect.provide(SqliteClient.layer({ filename }));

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

  const repo = PdsHost.layer([{ did, key }]).pipe(
    Layer.provide(
      SqliteClient.layer({ filename: `${directory}/pds-${label}.sqlite` }),
    ),
  );

  const origin = yield* launch(
    PdsRoutes.pipe(
      Layer.provide([
        repo,
        localSession([{ did, token: Redacted.make(token) }]),
      ]),
    ),
  );

  return { origin, did, signingKey: key.did() };
});
