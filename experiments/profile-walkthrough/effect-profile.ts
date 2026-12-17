import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { profileUrl } from "./fetch-profile.js";

const Profile = Schema.Struct({
  did: Schema.String,
  handle: Schema.String,
  displayName: Schema.optionalKey(Schema.String),
});

const readEffectProfile = Effect.fnUntraced(function* (actor: string) {
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const response = yield* client.get(profileUrl(actor), {
    headers: { accept: "application/json" },
  });

  const json = yield* response.json;
  return yield* Schema.decodeUnknownEffect(Profile)(json);
});

export function runEffectProfile(actor: string, request: typeof fetch = fetch) {
  return readEffectProfile(actor).pipe(
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This is the report's Effect runtime entry point.
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, request),
    Effect.runPromiseExit,
  );
}
