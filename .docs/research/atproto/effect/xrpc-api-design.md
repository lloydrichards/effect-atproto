---
type: Design
title: XRPC contracts and transport policy
description: How one descriptor serves clients and handlers while applications own authorization, retries and checkpoints.
tags: [atproto, effect, xrpc, api]
sources:
  - id: descriptors
    resource: ../../../../packages/core/src/Xrpc.ts
    title: XRPC operations and body descriptors
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/compare.ts
    title: Side-by-side XRPC fixture runner
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: XRPC paths, URL parameters, body types, and error envelopes
  - id: reference-integer-query
    resource: https://github.com/bluesky-social/atproto/blob/83c6d6cf4d458fd9154f98f46eb08ecb2514d65d/packages/lex/lex-schema/src/schema/params.ts#L285-L288
    title: Reference integer parameter coercion
  - id: client
    resource: ../../../../packages/core/src/XrpcClient.ts
    title: Client accessors, session binding and typed failures
  - id: pagination
    resource: ../../../../packages/core/src/Repo.ts
    title: Repository page traversal
  - id: server
    resource: ../../../../packages/core/src/XrpcServer.ts
    title: Groups, account verification and route registration
---

# XRPC contracts and transport policy

## Shared descriptors and explicit destinations

A descriptor carries the operation kind, literal NSID, schemas and declared error names. Generated and handwritten descriptors have the same contract. Preserve each schema's Effect requirements through the call. A client can use one descriptor directly. Only the server needs a group to check handler coverage and attach account policy.[^descriptors]

Use Effect `HttpClient` for the HTTP exchange. An early `HttpApi` comparison omitted a query default, accepted the wrong media type on a successful response and lost error details under strict status decoding. A shared XRPC decoder can enforce these rules once. Reconsider generated HTTP bindings if they preserve all three without a second decoding path.[^probe]

A public call chooses its origin explicitly. A [session](oauth-client-api-design.md#authenticate-at-the-pds) fixes the PDS origin. Keep procedure retries outside the generic client because a transport failure can hide a successful write.

## URL parameters

Use semantic values in handlers and derive the flat wire encoding from the field schemas. The XRPC path starts at the origin root. When a descriptor declares parameters, even an empty object passes through the codec.[^xrpc]

- Reject duplicate scalar keys. Decode an array from one or more occurrences in wire order. An explicit empty array would emit zero pairs and silently remove a filter, so reject it.
- Materialize defaults on the client for stable URLs and on the server for callers that omit the key. Preserve explicit zero, false and empty strings.
- Accept a complete decimal integer string with an optional leading minus, including padded digits. Reject exponents, whitespace and partial parses. Apply safe integer and field bounds after conversion, including for array elements.[^reference-integer-query]

## Media types and byte-body lifetime

Check the actual media type before exposing a body. A wildcard descriptor still needs a concrete outgoing type. Compare type and subtype case-insensitively and preserve received parameters. A supplied length is metadata. The transport controls whether a length header reaches the wire.[^client]

An upload source belongs to one attempt. Release it even when the server rejects the request before consuming it. Session clients accept buffered bytes and reject one-shot uploads. A download opens inside the caller's scope. Opening reports status and header failures. Later read failures belong to the body stream. Closing the scope releases an unread body.

Each subscription run owns one socket. Release it on early exit or interruption. A bounded reader can fail on overflow when the runtime cannot pause delivery. A message size limit and a queue capacity constrain different resources.

### Resume from application progress

A pagination cursor names the next page. An empty page can have a successor. Reject a repeated cursor before emitting that page. A subscription cursor names processed progress and can legitimately replay the boundary event. The [consumer owns that distinction](../protocol/synchronization.md#why-replay-stays-in-the-application).[^pagination]

## Typed failures

Separate invalid requests, transport failures, malformed responses and valid remote error envelopes. Preserve the observed HTTP status and `Retry-After`. An undeclared remote code still carries its wire name. A non-JSON error body is a response failure. A session send failure keeps the adapter's cause distinct from a missing response nonce.[^client]

## Server contract, handlers and routes

Lexicons name errors without assigning HTTP statuses. Each unary handler binding maps its declared codes to explicit 4xx or 5xx statuses. Translate internal failures at that boundary. Subscription errors travel in terminal frames after upgrade.[^server]

### Protected unary endpoints

The server selects protected queries and procedures by descriptor. Verify the target, audience and credentials before reading the body. Make `CurrentAccount` available only to that request's codecs and handler. A protected sibling must never satisfy a public handler's dependency. Check the account, operation and granted scope against the decoded input before mutation.[^server]

After verification, attach the verifier's nonce even on decoding failures and declared errors. Prevent caching responses that carry a nonce. A verifier outage is a server failure. Treating it as invalid credentials would prompt pointless reauthorization.

[^descriptors]: The descriptor retains operation-specific schemas and error literals.

[^probe]: The archived comparison ran identical responses through direct and generated clients.

[^xrpc]: The protocol specifies URL encoding, media types and error envelopes.

[^reference-integer-query]: The reference parser checks the complete decimal string before conversion.

[^client]: The client separates opening a response, consuming it and reporting failures.

[^pagination]: Repository pagination tracks visited cursors across pages.

[^server]: Server registration checks handler coverage and request-local authorization.
