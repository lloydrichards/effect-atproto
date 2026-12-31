---
type: Research
title: Research questions for the Effect AT Protocol stack
description: Experiments for the two-PDS demo and open questions about shared Effect protocol code.
status: draft
sources:
  - id: ui
    resource: https://effect.website/blog/effect-ui
    title: Effect UI in Effect 4.2
---

# Research questions for the Effect AT Protocol stack

Use the [agreed XRPC API](effect/xrpc-api-design.md) and [agreed OAuth client API](effect/oauth-client-api-design.md) as the starting point. The [two-PDS proof of concept](two-pds-proof-of-concept.md) gives the demo these choices support.

## Session recovery and replay

### Which operations can a session retry?

The [bound client](effect/oauth-client-api-design.md#authenticate-at-the-pds) supports buffered uploads and rejects one-shot streams before dispatch. The packed Node consumer preserves routing headers and JSON across a nonce challenge. The browser adapter rejects a changed PDS origin during refresh. These checks leave three questions.

- Which authenticated challenges prove that a mutation never ran? Repeat the [routing experiment](effect/xrpc-oauth-replay.md) through a real PDS migration with stale identity data. After a lost write response, compare the committed record before retrying.
- For [streamed bodies](effect/public-xrpc-api.md#streaming-http-bodies), can the transport close a rejected attempt and open a fresh source for every allowed retry? Check download ownership across HTTP adapters.
- For [protected operations](effect/public-xrpc-api.md#protected-unary-requests), how would optional credentials compose with other middleware? [Private subscriptions](effect/oauth-client-api-design.md#deferred-authenticated-subscriptions) remain deferred. A working adapter would need to handle a nonce on both HTTP 401 and 101 and release the socket at session expiry.

### Can multiple workers recover the same session?

The [sign-out experiment](effect/oauth-reference-spike.md#sign-out-during-refresh) observed a late replacement token after the cleanup deadline. The [stock client probe](effect/oauth-reference-spike.md#stock-client-0120) covers concurrent callers with one owner, a lost refresh response and sequential restart. The original fault injections also covered lost storage acknowledgements. Test abrupt process death during callback claim, refresh commit and sign-out. Check that only one worker refreshes and that an outstanding revocation has a known outcome or remains explicitly unconfirmed. Compare with the [nonce and rotation fixtures](effect/xrpc-oauth-resilience.md).

## Research for the two-PDS demo

The [local composer](two-pds-proof-of-concept.md#browser-implementation-slice) exercises Effect UI commands for protected writes and queries for timeline reads.[^ui] What happens when a public account changes PDS between DNS or HTTPS handle resolution and login? Repeat the flow after an issuer restart with durable state.

### Can the Relay recover updates from either PDS independently?

[Mixed-server replay](two-pds-proof-of-concept.md#mixed-server-replay) covers inclusive and exclusive providers, restart and a clean rebuild. The [large PDS restore](effect/concurrent-pds-restart.md#large-backup-and-restore) exceeded 16 MiB locally. Test a snapshot above the Relay’s 16 MiB recovery limit while a second provider advances. Check that the blocked provider keeps its last verified checkpoint. Compare the firehose and Jetstream [cursor guarantees](protocol/synchronization.md) separately.

### How can a new AppView join a live stream?

The [AppView](two-pds-proof-of-concept.md#appview-implementation-slice) detects a replaced checkpoint. If the Relay has discarded that event, how can a fresh index backfill and join live traffic without losing edits? Compare the rebuilt view with a clean replay, including changes while an account was hidden.

### Can one host recover mixed batches across accounts?

The [durable host](effect/concurrent-pds-restart.md#durable-block-storage) covers mixed-batch rollback and a crash on either side of a single-record commit separately. Combine them by killing a writer during a mixed batch for one DID while a second DID advances. Verify that the batch leaves either one complete signed event or no change, then compare both account heads and the shared sequence with a clean replay.

## Shared protocol research

The [SDK package map](sdks/effect-coverage.md#what-to-own-and-what-to-reuse) separates shared code from application policy. Record the revisions, invocation, result and limits of each comparison.

- Can a [bound account](effect/oauth-client-api-design.md#authenticate-at-the-pds) read a profile through the PDS proxy, upload an image, publish a post and edit it without losing extra fields? Exercise a stale record CID and verify blob cleanup after the last reference disappears.
- Can a generated HTTP API preserve defaults, response media checks and error handling on authenticated calls? Extend the [buffered](effect/xrpc-client.md) and [streaming](effect/xrpc-streaming.md) comparisons.
- Which differences appear across a full application catalog? Extend the [generated schema comparison](sdks/effect-coverage.md#generated-schema-parity) with production documents and [unknown union members](lexicon-open-union-probe.md). Check decoded values and type inference against the [data model](protocol/lexicon-and-data-model.md).
- How do the [Statusphere measurements](sdks/effect-coverage.md#generating-a-custom-collection) scale? Compare import cost, declaration size and browser output for a single endpoint and a full application catalog. Use the [official Lex SDK](sdks/official-lex-sdk.md) and [atcute](sdks/atcute.md) as references.

[^ui]: [Effect UI in Effect 4.2](https://effect.website/blog/effect-ui).
