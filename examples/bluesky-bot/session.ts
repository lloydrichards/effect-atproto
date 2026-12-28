import { Syntax, Xrpc, XrpcClient } from "@effect-atproto/core";
import {
  Config,
  Console,
  Data,
  Effect,
  Redacted,
  Schema,
  String as Text,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

const sessionTimeout = "15 seconds";
const token = Schema.Redacted(Schema.NonEmptyString);

// Catch accidental use of an ordinary account password before contacting the PDS.
const appPassword = Schema.Redacted(
  Schema.String.check(Schema.isPattern(/^[a-z0-9]{4}(?:-[a-z0-9]{4}){3}$/iu)),
);

const settings = Config.all({
  service: Config.schema(
    Schema.URLFromString.check(
      Schema.makeFilter(
        (url) => url.protocol === "https:" && url.href === url.origin + "/",
      ),
    ),
    "BSKY_PDS",
  ),
  handle: Config.schema(Syntax.Handle, "BSKY_TEST_HANDLE").pipe(
    Config.map(Text.toLowerCase),
  ),
  repo: Config.schema(Syntax.Did, "BSKY_TEST_DID"),
  password: Config.schema(appPassword, "BSKY_APP_PASSWORD"),
});

const create = Xrpc.procedure("com.atproto.server.createSession", {
  input: Xrpc.json(
    Schema.Struct({ identifier: Syntax.Handle, password: appPassword }),
  ),
  output: Xrpc.json(
    Schema.Struct({
      did: Syntax.Did,
      handle: Syntax.Handle,
      active: Schema.optionalKey(Schema.Boolean),
      accessJwt: token,
      refreshJwt: token,
    }),
  ),
});

const remove = Xrpc.procedure("com.atproto.server.deleteSession", {});

class SessionError extends Data.TaggedError("SessionError")<{
  readonly reason: "Settings" | "Login" | "AccountMismatch";
  readonly cause?: Redacted.Redacted<unknown>;
}> {}

export const login = Effect.gen(function* () {
  const { service, handle, repo, password } = yield* settings.pipe(
    Effect.mapError(
      (cause) =>
        new SessionError({ reason: "Settings", cause: Redacted.make(cause) }),
    ),
  );

  const origin = service.origin;
  const http = yield* HttpClient.HttpClient;

  // Only the configured origin and the exact POST endpoint can receive each token.
  const authorized = (nsid: string, credential: typeof token.Type) =>
    XrpcClient.Client.make.pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.mapRequest(http, (request) =>
          request.method === "POST" && request.url === origin + "/xrpc/" + nsid
            ? HttpClientRequest.bearerToken(request, credential)
            : request,
        ),
      ),
    );

  const session = yield* Effect.acquireRelease(
    XrpcClient.procedure(create, {
      origin,
      input: { identifier: handle, password },
    }).pipe(
      Effect.timeout(sessionTimeout),
      Effect.mapError(
        (cause) =>
          new SessionError({ reason: "Login", cause: Redacted.make(cause) }),
      ),
    ),
    ({ refreshJwt }) =>
      authorized(remove.nsid, refreshJwt).pipe(
        Effect.flatMap((client) => client.procedure(remove, { origin })),
        Effect.timeout(sessionTimeout),
        Effect.catch(() =>
          Console.error(
            "Session cleanup failed. Check the test account's app password.",
          ),
        ),
      ),
  );

  if (
    session.did !== repo ||
    Text.toLowerCase(session.handle) !== handle ||
    session.active === false
  )
    return yield* new SessionError({ reason: "AccountMismatch" });

  const client = yield* authorized(
    "com.atproto.repo.createRecord",
    session.accessJwt,
  );

  return { origin, repo, client };
});
