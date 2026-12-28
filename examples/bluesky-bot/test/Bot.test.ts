// https://atproto.com/specs/handle#usage-and-implementation-guidelines
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import {
  Config,
  Effect,
  FileSystem,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { HttpServerRequest, HttpServerResponse as Response } from "effect/http";
import { NetAddress } from "effect/net";
import { ChildProcess } from "effect/process";
import { expect, it } from "vitest";

const did = "did:example:Bot";
const handle = "bot.example.com";
const text = "Hello from Effect!";
const collection = "app.bsky.feed.post";
const rkey = "3k3j5tcp4432a";
const uri = `at://${did}/${collection}/${rkey}`;
const cid = "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu";

const localPds = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped();
  const cert = dir + "/cert.pem";
  const key = dir + "/key.pem";

  const openssl = yield* ChildProcess.make({ forceKillAfter: "1 second" })`
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes
      -days 1 -subj /CN=localhost -addext subjectAltName=IP:127.0.0.1
      -keyout ${key} -out ${cert}
  `;

  expect(yield* openssl.exitCode).toBe(0);

  const server = yield* BunHttpServer.make({
    hostname: "127.0.0.1",
    port: 0,
    tls: {
      key: yield* fs.readFileString(key),
      cert: yield* fs.readFileString(cert),
    },
  });

  return { server, cert };
});

const login = "POST /xrpc/com.atproto.server.createSession";
const write = "POST /xrpc/com.atproto.repo.createRecord";
const read = "GET /xrpc/com.atproto.repo.getRecord";
const logout = "POST /xrpc/com.atproto.server.deleteSession";

const run = Effect.fnUntraced(function* (scenario: string) {
  const { server, cert } = yield* localPds;
  const calls: Array<string> = [];
  let record: unknown;

  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = yield* Effect.fromOption(HttpServerRequest.toURL(request));
      const call = request.method + " " + url.pathname;
      calls.push(call);

      switch (call) {
        case login:
          yield* HttpServerRequest.schemaBodyJson(
            Schema.Struct({ identifier: Schema.Literal(handle) }),
          );

          if (scenario === "failed login")
            return Response.jsonUnsafe(
              {
                error: "AuthenticationRequired",
                message: "private login detail",
              },
              { status: 401 },
            );

          return Response.jsonUnsafe({
            did: scenario === "wrong DID" ? Text.toLowerCase(did) : did,
            handle:
              scenario === "wrong handle"
                ? "other.example.com"
                : "Bot.example.com",
            accessJwt: "access",
            refreshJwt: "refresh",
          });
        case write: {
          if (request.headers["authorization"] !== "Bearer access")
            return Response.empty({ status: 401 });

          const body = yield* HttpServerRequest.schemaBodyJson(
            Schema.Struct({ record: Schema.Unknown }),
          );

          record = body.record;

          return Response.jsonUnsafe({ uri, cid });
        }

        case read: {
          if (request.headers["authorization"] !== undefined)
            return Response.empty({ status: 401 });

          const query = HttpServerRequest.searchParamsFromURL(url);

          if (
            query["repo"] !== did ||
            query["collection"] !== collection ||
            query["rkey"] !== rkey ||
            query["cid"] !== cid
          )
            return Response.empty({ status: 404 });

          if (scenario === "failed readback")
            return Response.empty({ status: 503 });

          const value =
            scenario === "wrong text" && Schema.is(Schema.JsonObject)(record)
              ? { ...record, text: "A different post" }
              : record;

          return Response.jsonUnsafe({ uri, cid, value });
        }

        case logout:
          return Response.empty({
            status:
              scenario !== "failed cleanup" &&
              request.headers["authorization"] === "Bearer refresh"
                ? 200
                : 401,
          });
        default:
          return Response.empty({ status: 404 });
      }
    }),
  );

  const args = scenario === "preview" ? [text] : ["--publish", text];

  const bot = yield* ChildProcess.make("bun", ["start", ...args], {
    forceKillAfter: "1 second",
    env: {
      PATH: yield* Config.String("PATH"),
      NODE_EXTRA_CA_CERTS: cert,
      BSKY_PDS: NetAddress.formatUrlUnsafe(server.address, "https"),
      BSKY_TEST_HANDLE: "BoT.Example.com",
      BSKY_TEST_DID: did,
      BSKY_APP_PASSWORD: "xxxx-xxxx-xxxx-xxxx",
    },
  });

  const output = yield* bot.all.pipe(Stream.decodeText(), Stream.mkString);
  const code = yield* bot.exitCode;

  return { code, output, calls, record };
});

const publish = [login, write, read, logout];
const rejected = [login, logout];

it.for([
  ["preview", [], 0, "Dry run " + text],
  ["publish", publish, 0, `${uri} ${cid}\nVerified.`],
  ["failed cleanup", publish, 0, "Session cleanup failed"],
  ["failed login", [login], 1, "Login failed"],
  ["failed readback", publish, 1, "verification failed"],
  ["wrong text", publish, 1, "verification failed"],
  ["wrong DID", rejected, 1, "No post sent"],
  ["wrong handle", rejected, 1, "No post sent"],
] as const)(
  "one-shot bot: %s",
  ([scenario, calls, code, message], { signal }) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const result = yield* run(scenario);

        expect(result.calls, result.output).toEqual(calls);
        expect(result.code, result.output).toBe(code);
        expect(result.output).toContain(message);
        expect(Text.includes(result.output, "Session cleanup failed")).toBe(
          scenario === "failed cleanup",
        );
        expect(result.output).not.toContain("private login detail");
        expect(Text.includes(result.output, `${uri} ${cid}`)).toBe(
          result.calls.includes(read),
        );
        expect(Text.includes(result.output, "Verified.")).toBe(
          scenario === "publish" || scenario === "failed cleanup",
        );
        expect(result.record).toEqual(
          result.calls.includes(write)
            ? expect.objectContaining({ text })
            : undefined,
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
      { signal },
    ),
);
