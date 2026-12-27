import { Data, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Client as XrpcClient } from "../../src/XrpcClient.js";

export const withXrpcClient = Effect.provide(
  XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
);

export type Fetch = typeof FetchHttpClient.Fetch.Service;

export class WebFixtureError extends Data.TaggedError("WebFixtureError")<{
  readonly cause: unknown;
}> {}

// Tests call Web handlers and read native response bodies directly.
export const web = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new WebFixtureError({ cause }),
  });

// The Fetch service requires the callback to return a native response asynchronously.
export const respond = (response: Response) =>
  Effect.runPromise(Effect.succeed(response));

// Keep the real HTTP client and supply only the responses at the fetch boundary.
export function scriptedHttp(...responses: Array<Response>) {
  const requests: Array<Request> = [];

  const fetchResponse: Fetch = (input, init) => {
    const request = new Request(input, init);
    const response = responses.shift();
    requests.push(request);

    if (!response) {
      const unexpected = Effect.fail(
        new WebFixtureError({ cause: request.url }),
      );

      return Effect.runPromise(unexpected);
    }

    return respond(response);
  };

  const transport = Layer.succeed(FetchHttpClient.Fetch, fetchResponse);
  const layer = Layer.merge(FetchHttpClient.layer, transport);
  const client = XrpcClient.layer.pipe(Layer.provideMerge(layer));

  return { requests, layer, client };
}
