---
type: Experiment
title: Streaming XRPC uploads, downloads, and cancellation
description: Side-by-side replay of wildcard blob media types, fixed CAR downloads, and stream lifetimes on Effect 4.2.0.
tags:
  - effect
  - xrpc
  - stream
sources:
  - id: xrpc
    resource: https://atproto.com/specs/xrpc#blob-upload-and-download
    title: AT Protocol XRPC media types and blobs
  - id: blob-spec
    resource: https://atproto.com/specs/blob#blob-lifecycle
    title: AT Protocol blob lifecycle and HTTP headers
  - id: upload-lexicon
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/repo/uploadBlob.json
    title: Pinned uploadBlob Lexicon
  - id: blob-lexicon
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/sync/getBlob.json
    title: Pinned getBlob Lexicon
  - id: car-lexicon
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/sync/getRepo.json
    title: Pinned getRepo Lexicon
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/compare-streaming.ts
    title: Side-by-side streaming fixture runner
  - id: effect-fetch
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/http/FetchHttpClient.ts
    title: Effect 4.2.0 Fetch adapter
  - id: effect-http
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/http/HttpClient.ts
    title: Effect 4.2.0 HttpClient request ownership and reader finalizers
  - id: effect-http-api
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/http-api/HttpApiClient.ts
    title: Effect 4.2.0 generated streaming client
---

# Streaming XRPC uploads, downloads, and cancellation

`com.atproto.repo.uploadBlob` takes a wildcard body and returns JSON blob metadata. `com.atproto.sync.getBlob` has a wildcard response. `com.atproto.sync.getRepo` declares a specific CAR media type. XRPC uses wildcard patterns to describe which media types an operation accepts. Blob uploads should send the actual content type and a length when available. A PDS may sniff the media and return a different type in the blob metadata.[^xrpc][^blob-spec][^upload-lexicon][^blob-lexicon][^car-lexicon]

## Original setup

The archived `compare-streaming.ts` harness ran on Bun 1.4.2 with Effect 4.2.0.[^probe]

The [buffered comparison](xrpc-client.md) and this replay share fixture descriptors and client constructors. Here both clients run through `FetchHttpClient` with an injected Fetch function. The function inspects Web request bodies, returns controlled Web response streams, and records the actual abort signals at the adapter boundary. All bytes, blob metadata, and the early 413 are synthetic. The replay measures stream pulls, reader cancellation and upload finalization. HTTP connection behavior, browser streaming constraints, and what a PDS does with a partially received upload remain outside the measurement.[^probe][^effect-fetch]

## Media types and data flow

| Case                                                                     | Direct `HttpClient`                                                                                                                                               | Generated `HttpApiClient`                                                                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Wildcard upload with concrete `image/png` or `text/plain; charset=utf-8` | `bodyStream` took the MIME type per call. Fetch received the exact header and read both chunks through a Web stream. The JSON result had the expected blob shape. | A typed per-call header overrode the payload schema's MIME type. Fetch saw the same header, chunk sequence, and decoded result.               |
| Generated upload without a per-call type                                 | The direct prototype's method requires a content type argument.                                                                                                   | `StreamUint8Array({ contentType: "*/*" })` put literal `*/*` in the request header. The mock recorded it as a probe of the generated default. |
| Upload with known length                                                 | The call supplied length with the stream, and Fetch received no `Content-Length` header.                                                                          | The call supplied the header, and Fetch received no `Content-Length` header. The shared adapter strips it before dispatch.                    |
| Wildcard download                                                        | Both MIME values arrived unchanged, alongside the length and the byte stream.                                                                                     | `WithHeaders(StreamUint8Array(...), ...)` retained those headers alongside the stream.                                                        |
| Fixed CAR download served as `text/plain`                                | The response check rejected the MIME mismatch before returning a stream.                                                                                          | With one decoder for HTTP 200, the generated call exposed the bytes even though the declared CAR type differed.                               |

The generated path needs an explicit concrete upload header for wildcard payloads and a response guard where a fixed type matters. For downloads with a wildcard contract, return the server's actual type with the stream and keep it distinct from codec selection. A known-length call still needs qualification on the intended transport and PDS. This replay observed the headers passed into Fetch.[^probe][^xrpc][^blob-spec][^effect-fetch][^effect-http-api]

## Cancellation and resource ownership

| Cancellation point                                                                                 | Observed behavior                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload interrupted before response headers, after the first chunk was read                         | Both aborted the adapter signal, ran the upload source finalizer, and released the fixture's upload reader.                                                                                                                                                                                                            |
| Server returned a JSON 413 after the first chunk, with the upload source still open                | The direct client read the error JSON, which stopped the upload before the request scope closed. The generated client returned an undeclared-status failure with an unread response body. Its upload remained active at the failure boundary. Closing `HttpClient.withScope` then aborted it and finalized the source. |
| Download stopped after one chunk, or the consumer fiber was interrupted during a pending next read | Both unscoped Effect-backed response streams called the Web body's `cancel` and aborted the adapter signal.                                                                                                                                                                                                            |
| Call received download headers and discarded the body                                              | With `HttpClient.withScope`, both aborted the adapter signal when the scope closed. The fixture confirmed zero body pulls.                                                                                                                                                                                             |

When code may reject or discard a response before consuming it, the owning scope can release the transport independently of body decoding. Keep that scope alive while the body is in use. The early 413 experiment shows why a typed failure alone is insufficient evidence of upload cleanup. A retry after a partial upload also needs a fresh source and a separate decision about whether replay is safe.[^probe][^effect-fetch][^effect-http]

The [fake-session comparison](xrpc-oauth-replay.md) exercises opening a fresh byte source after a confirmed auth rejection. [Streams and resources](streams-and-resources.md) covers the separate lifetime and checkpoint semantics for subscriptions.

[^xrpc]: [AT Protocol XRPC media types and blobs](https://atproto.com/specs/xrpc#blob-upload-and-download)

[^blob-spec]: [AT Protocol blob lifecycle and HTTP headers](https://atproto.com/specs/blob#blob-lifecycle)

[^upload-lexicon]: [Pinned uploadBlob Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/repo/uploadBlob.json)

[^blob-lexicon]: [Pinned getBlob Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/sync/getBlob.json)

[^car-lexicon]: [Pinned getRepo Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/sync/getRepo.json)

[^probe]: Streaming fixture runner in the archived `xrpc/compare-streaming.ts`.

[^effect-fetch]: [Effect 4.2.0 Fetch adapter](https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/http/FetchHttpClient.ts)

[^effect-http]: [Effect 4.2.0 HttpClient request ownership and reader finalizers](https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/http/HttpClient.ts)

[^effect-http-api]: [Effect 4.2.0 generated streaming client](https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/http-api/HttpApiClient.ts)
