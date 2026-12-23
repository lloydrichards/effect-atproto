/**
 * The demo HTTP contract combines a health check and a greeting in {@link Api}.
 */
import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

/**
 * Decodes the JSON response from `GET /hello`.
 *
 * **Example** (Read a greeting)
 *
 * ```ts
 * import { ApiResponse } from "@repo/domain/Api";
 * import { Schema } from "effect";
 *
 * const greeting = Schema.decodeUnknownSync(ApiResponse)({ message: "Hello!" });
 * ```
 */
export const ApiResponse = Schema.Struct({
  message: Schema.String,
});

/**
 * The greeting message decoded by {@link ApiResponse}.
 */
export type ApiResponse = typeof ApiResponse.Type;

/**
 * The health check returns a JSON string from `GET /`.
 */
export class HealthGroup extends HttpApiGroup.make("health").add(
  HttpApiEndpoint.get("get", "/", { success: Schema.String }),
) {}

/**
 * The greeting endpoint returns an {@link ApiResponse} from `GET /hello`.
 */
export class HelloGroup extends HttpApiGroup.make("hello")
  .add(HttpApiEndpoint.get("get", "/", { success: ApiResponse }))
  .prefix("/hello") {}

/**
 * The shared endpoint definitions for health and greeting handlers and clients.
 */
export const Api = HttpApi.make("Api").add(HealthGroup).add(HelloGroup);
