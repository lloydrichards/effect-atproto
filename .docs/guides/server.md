# Server writing and review assignments

Follow the [standalone setup and handoff](README.md#handoff-for-every-page). Give each exercise one observable result. A developer can implement a query, run a view or verify an update without deploying a complete AT Protocol network. Keep the in-memory example usable without signing keys, accounts or databases. Use SDK tests and the larger demo as writer evidence only.

## Completed guides to preserve

| ID  | Page                                                                                                                                                                      | Regression check                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | [Publish from two servers to one timeline](../../apps/docs/app/content/tutorials/stack.mdx)                                                                               | In `local-timeline`, save both posts before starting the Relay. Read the merged view, edit one URI and filter it out. The author still returns the edit. Restarting the AppView reads the latest values. Restarting the authors clears their state. |
| S2  | [Why a post can be missing](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/explanation/timeline.mdx) | Hide the diagram and reconstruct two reads around a signed edit. Separate an outdated copy from a deliberately hidden post. The local `#post` example does not sign or verify updates.                                                              |
| S3  | [Serve a typed query](../../apps/docs/app/content/tutorials/serve-query.mdx)                                                                                              | In `serve-query`, fetch two pages, compare an invalid cursor with an invalid limit and break the shared output type. The single cursor works only for the fixed pair.                                                                               |

## S4 · Persist and verify a repository update

**Task.** Save a post, verify its signed update independently, stop the program and reopen the verified copy. Explain which bytes and identifiers made the restart possible.

**Writer.** Add `tutorials/verify-update.mdx`. Start in a fresh `signed-posts` Node project. Include the SDK, its exact Effect peer, the compatible optional repository peer and any signing dependency used by the example. Verify all imports from a packed install. Use a disposable local identity with an explicit trusted public key. Never ask readers to paste a real account key.

1. Create a small record with a stable key. Show the URI and record CID, then use the SDK's staged write to obtain a snapshot, commit and diff. Distinguish staging from durable storage.
2. Give a second program the expected DID, trusted public key and update. Verify the first update with no prior snapshot. Persist the verified snapshot and its head together. Explain how the trust decision was made before receiving the message.
3. Stop both programs. Reopen the saved state and stage a second update at the same URI. Verify it against the previous snapshot. Show which values changed and how the reader gets the new text.
4. Reject a mismatched key or discontinuous update and show that the previous verified version remains readable. Give cleanup steps for temporary files and local data.

The exercise models a signed repository boundary. It does not implement public identity discovery, authentication, network federation or recovery from missing history. Never treat the C3 unsigned replay as a valid source of signed test commits. Give S5 a documented way to consume the verified changes without depending on workspace code.

**Reviewer.** Start in an empty directory and use only the article. Compare a first write, an edit and a restart. Check that an untrusted update cannot replace the verified snapshot. Ask the reader to identify the record CID, commit CID and expected previous head. Verify that the example cleans up its own files.

**Evidence.** [SDK peer versions](../../packages/atproto/package.json), [SignedRepo](../../packages/atproto/src/SignedRepo.ts), [signed repository tests](../../packages/atproto/test/SignedRepo.test.ts) and [archive tests](../../packages/atproto/test/Car.test.ts).

## S6 · Find the delay between publishing and seeing a post

**Task.** Determine whether a late read reflects slow delivery or the gap between two polls.

**Writer.** Extend [Trace a local write](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/how-to/trace-write.mdx) after its working probe. Keep the original four-file network and add a bounded timing experiment. Identify one edit by its URI and distinctive text. From one client clock, record when the write starts, the receipt arrives and the first matching timeline response returns. Check the author and Relay independently if the view misses it.

Show that two polls constrain the time at which the edit became visible but cannot establish the exact indexing time. Avoid subtracting unrelated process clocks. Supply a controlled indexing delay and a separate polling interval change, then restore both. Include a finite timeout. If the deadline passes, report the last observed value and the missing observation. A filter can deliberately hide the post.

**Reviewer.** Run one case with delayed indexing and prompt polls, one with a long polling interval and one hidden edit. Distinguish a missing measurement from zero duration. Explain why a successful probe on a new connection cannot prove the AppView received the original message. Check that no background client remains after the timeout.

**Evidence.** [S1 sources and filter](../../apps/docs/app/content/tutorials/stack.mdx), [S2 polling example](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/explanation/timeline.mdx) and [the existing probe](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/how-to/trace-write.mdx).

## S5 · Build a timeline that selects different posts

**Task.** Build a second view of the same verified changes. Change its rule and recover after a restart without disrupting the first view.

**Writer.** Add `how-to/custom-timeline.mdx` after S4. Reuse its verified inputs and include every new file. Give each view separate persistent state. Start with a shared set of visible posts. Let the second view keep only questions, then edit a question into a statement and explicitly delete a different record. Show which view deletes a row and which underlying records still exist. Use S4's documented restart boundary. Keep a reader's progress consistent with its stored rows. Explain when a changed rule requires rebuilding from a snapshot or full history.

**Reviewer.** Compare both views after a create, an edit that changes eligibility, an empty record and a delete. Stop one view, change the source and reopen it. Compare its rows with a clean rebuild. Verify that a failure during persistence leaves a usable previous state and that restarting does not duplicate rows.

**Evidence.** [Projection](../../apps/appview/src/Projection.ts), [store](../../apps/appview/src/Store.ts) and [AppView tests](../../apps/appview/test/AppView.test.ts). These are implementation examples for the writer, separate from reader dependencies.

## An optional experiment with polling

Give the reader the S2 scenario with no interaction. Bob saves at 0 ms and indexing finishes at 168 ms. Ask which text Alice sees at 100 ms and 900 ms, then move the second read to 250 ms. Ask what changes when the selection rule excludes the post.

If readers still conflate the saved, indexed and displayed versions, assign one writer a small MDX component beside S2. Show the three values as text and let readers advance, step back, reset and move the second read. Keep indexing fixed and label all times as simulated. Reuse existing atoms. Avoid live sockets and automatic playback.

**Reviewer.** Both schedules show the old version at 100 ms and the new version on the second read if eligible. An excluded record stays absent. The same exercise must work from prerendered text with JavaScript disabled. Test keyboard focus, status announcements, both themes, reduced motion and a narrow viewport. Keep the widget only if it improves the original reading task.
