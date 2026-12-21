import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { XrpcClient } from "../../src/index.js";

// Keep the real HTTP client and supply only the responses at the fetch boundary.
export function scriptedHttp(...responses: Array<Response>) {
  const requests: Array<Request> = [];

  const transport = Layer.succeed(FetchHttpClient.Fetch, (input, init) => {
    const request = new Request(input, init);
    const response = responses.shift();
    requests.push(request);

    if (!response)
      return Promise.reject(new Error(`Unexpected request to ${request.url}`));

    return Promise.resolve(response);
  });

  const layer = Layer.merge(FetchHttpClient.layer, transport);
  const client = XrpcClient.layer.pipe(Layer.provideMerge(layer));

  return { requests, layer, client };
}
