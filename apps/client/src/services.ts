import { XrpcClient } from "effect-atproto";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

export const accounts = [
  {
    handle: import.meta.env.VITE_PDS_A_HANDLE ?? "alice.test",
    origin: import.meta.env.VITE_PDS_A_ORIGIN ?? "http://localhost:9001",
  },
  {
    handle: import.meta.env.VITE_PDS_B_HANDLE ?? "bob.test",
    origin: import.meta.env.VITE_PDS_B_ORIGIN ?? "http://localhost:9002",
  },
] as const;

export const appViewOrigin =
  import.meta.env.VITE_READ_ONLY === "1" && typeof window !== "undefined"
    ? window.location.origin
    : (import.meta.env.VITE_APPVIEW_ORIGIN ?? "http://127.0.0.1:9004");

export const BrowserXrpc = XrpcClient.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

export const browserRequest =
  (options: RequestInit, propagateTrace = false) =>
  <A, E, R>(request: Effect.Effect<A, E, R>) =>
    request.pipe(
      Effect.provideService(
        HttpClient.TracerPropagationEnabled,
        propagateTrace,
      ),
      Effect.provideService(FetchHttpClient.RequestInit, {
        ...options,
        credentials: "omit",
        redirect: "error",
      }),
    );
