# Client writing and review assignments

Use the [standalone setup and handoff](README.md#handoff-for-every-page). Each heading below covers one page and one independent review. All reader files live in `bluesky-profile`. Use the [SDK source](../../packages/atproto/src) and [tests](../../packages/atproto/test) as writer evidence. Keep the npm path usable without a clone, credentials or services from the example application.

## Completed guides to preserve

| ID  | Page                                                                                      | Regression check                                                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | [Read a public profile](../../apps/docs/app/content/tutorials/profile.mdx)                | Run with a handle, then its DID. Omitting `Effect.runPromise` sends no request. A reply without `did` fails decoding.                                              |
| C2  | [Fetch recent posts](../../apps/docs/app/content/tutorials/feed.mdx)                      | A reader can tell a failed refresh from an empty result and sample data. A live URI works in C7.                                                                   |
| C3  | [Follow repository changes](../../apps/docs/app/content/tutorials/subscribe.mdx)          | Test one event, Bob's four changes, an unsequenced notice, a silent server and a closed connection. Every run must exit.                                           |
| C4  | [How a client and server share a query](../../apps/docs/app/content/explanation/xrpc.mdx) | Change the actor, then the host. Explain where numeric parameters and the reply are decoded and which cursor decisions belong to the handler.                      |
| C5  | [Find and call an operation](../../apps/docs/app/content/how-to/find-operation.mdx)       | Discover a second operation from its Lexicon. Identify the provider, inputs and client method. Follow one page cursor without changing the request's other fields. |

## C6 · Find the account behind a handle

**Task.** A profile displays `@Bsky.app`. Determine the account ID and explain what evidence supports it.

**Writer.** Extend [Resolve a handle](../../apps/docs/app/content/how-to/resolve-handle.mdx). Keep the provider lookup and separate reverse check. Make the display prefix, lowercase lookup and optional syntax check explicit. Supply a controlled DID document in a separate runnable example. Change just the claimed handle to show `handle-mismatch`. Explain that injecting a previously observed provider answer checks the reverse claim without repeating domain lookup. Link to C8 for a missing provider result and C7 for the stored profile.

**Reviewer.** Try a mixed-case display handle, a syntactically plausible unknown name and a mismatched claim. Distinguish the local check, provider response and document fetch. A mismatch must never print a verified pair.

**Evidence.** [Resolver](../../packages/atproto/src/Identity.ts), [identity tests](../../packages/atproto/test/Identity.test.ts) and [identifier syntax](../../packages/atproto/src/Syntax.ts).

## C7 · Read the record behind a post

**Task.** Compare a feed entry with the version the author currently stores and explain an apparent disagreement.

**Writer.** Keep [the existing URI reader](../../apps/docs/app/content/how-to/read-record.mdx). It accepts a full DID-based URI and also reads a profile at `self`. Add a deterministic worked comparison for readers without a live post. Use a controlled HTTP response for a changed record at the same URI, then for a deleted record. Label the fixture and distinguish missing CID, missing PDS service and a declared `RecordNotFound`. Keep DID discovery ahead of host selection. Link back to C2 for live data.

**Reviewer.** Use two real URIs, then a fixture with no PDS, a missing key, a changed CID and an omitted CID. Explain what can be concluded in each case. A fictional URI must never be presented as a working public request.

**Evidence.** [Repo.getRecord](../../packages/atproto/src/Repo.ts), [repository tests](../../packages/atproto/test/Repo.test.ts) and [C2 response schema](../../apps/docs/app/examples/feed.ts).

## C8 · Handle a missing account without hiding failures

**Task.** Return a friendly result for a known provider error while preserving other failures.

**Writer.** Extend [Handle XRPC errors](../../apps/docs/app/content/how-to/xrpc-errors.mdx). Keep the fixed Fetch response so the exercise works offline. Add small selectable cases for an unreachable host, an HTML error and malformed success JSON alongside the declared and unexpected 400 codes. Explain where to branch on the outer tag and how `Declared` narrows the remote code. Leave unrelated failures visible to the caller. Distinguish a request rejected locally from one received by the server.

**Reviewer.** Run every case. Only `Declared` with `HandleNotFound` should print the missing-account result. Record the outer tags and whether Fetch ran. Remove the fixture and repeat with a public account.

**Evidence.** [XRPC client](../../packages/atproto/src/XrpcClient.ts) and [client tests](../../packages/atproto/test/XrpcClient.test.ts).

## C9 · Apply post changes to a local view

**Task.** From an empty map, follow a single account's post through creation, editing, hiding and deletion.

**Writer.** Add `how-to/apply-posts.mdx`. Start with the [C3 replay](../../apps/docs/public/examples/replay.mjs) in `changes` mode. Keep the subscription finite. For each matching commit, inspect every operation under `app.bsky.feed.post/`. Build the URI from the repository DID and operation path. For creates and updates, locate the CID in the CAR, decode the block and check the expected post schema. For a delete, remove the URI without reading a block. Log the action and visible row after each change. Stop on a missing block before changing the index. Explain that the replay uses unsigned placeholders and that decoding is independent of signature verification.

**Reviewer.** Check that Alice's identical key does not overwrite Bob's post. Test an unrelated operation, a changed CID, the blank edit, deletion of a hidden row and `broken` mode. Explain why hiding an entry differs from losing a block. Check that C3's original commands still work after any fixture changes.

**Evidence.** [Archive reader](../../packages/atproto/src/Car.ts), [record decoder](../../packages/atproto/src/LexCbor.ts), [stream messages](../../packages/atproto/src/Sync.ts) and [projection tests](../../apps/appview/test/AppView.test.ts).

## C10 · Resume a consumer after a disconnect

**Task.** Stop after an edit, reopen the view and resume from the last durable event.

**Writer.** Add `how-to/resume-consumer.mdx` after C9. Give the local replay an explicit cursor-aware mode. Its existing `changes` mode always starts from the beginning. Document the new mode's boundary behavior and keep older modes stable. Store the source identity, sequence and boundary identity in the same transaction as the view change. Advance past irrelevant sequenced events while inspecting notices before account filters. Handle duplicate delivery and a changed boundary separately. For `OutdatedCursor`, stop and reconcile from a known complete source. State when a snapshot is needed. Do not imply all providers support the same retention or replay rules.

**Reviewer.** Interrupt before and after commit. Replay a matching boundary, a conflicting event, an expired cursor and a notice with no sequence. Verify that a failed transaction never advances the checkpoint, a retry never duplicates a row and an unresolved gap leaves the last usable view intact.

**Evidence.** [Subscription tests](../../packages/atproto/test/XrpcSubscription.test.ts), [mixed replay](../../apps/appview/test/mixed-replay.ts), [consumer transactions](../../apps/appview/src/Store.ts) and [Sync](../../packages/atproto/src/Sync.ts).
