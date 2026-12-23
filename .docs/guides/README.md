# Guide roadmap

The [article purpose audit](purpose-audit.md) consolidated 18 articles into 15. The earlier phases below record what we tried. Use the current paths when planning new work.

- **Client queries.** Start with a [profile](../../apps/docs/app/content/tutorials/profile.mdx) or [find another operation](../../apps/docs/app/content/how-to/find-operation.mdx). Compare feed entries with the [stored record](../../apps/docs/app/content/how-to/read-record.mdx).
- **Client subscriptions.** [Follow changes](../../apps/docs/app/content/tutorials/subscribe.mdx), decode records, and save a checkpoint. Readers can start here with an empty project.
- **Servers.** [Serve a query](../../apps/docs/app/content/tutorials/serve-query.mdx) or [verify signed updates](../../apps/docs/app/content/tutorials/verify-update.mdx). The [two-server example](../../apps/docs/app/content/tutorials/stack.mdx) shows custom subscriptions and their troubleshooting steps.

[Phase 2.5 audit](phase-2-5.md) · [Client assignments](client.md) · [Server assignments](server.md) · [Original audit](audit.md)

## Standalone examples for the SDK release

Phases 1 and 2 introduced two starting points. The [client project](../../apps/docs/app/content/tutorials/profile.mdx) reads public data and can consume synthetic or live events. The [four-file network](../../apps/docs/app/content/tutorials/stack.mdx) stores one post per author in memory, merges two subscriptions and filters a timeline. Readers can already run each service separately, trace an edit and change the filter. The [typed query](../../apps/docs/app/content/tutorials/serve-query.mdx) is a separate pagination exercise.

Phase 2.5 repaired the connections between these guides. It replaces the original plan to teach from a Git checkout. Keep the two-PDS application as optional background. Use its source and tests as evidence for writers. Include each file the reader needs or link directly to the exercise that creates it.

| Project           | What a reader can rely on                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bluesky-profile` | Node 24+, npm, public reads without sign-in. The downloaded replay serves synthetic `subscribeRepos` frames on loopback port 13013. The placeholder roots are unsigned.                                      |
| `local-timeline`  | The two authors use 14001 and 14002, the Relay uses 14003 and the AppView uses 14004. The custom `#post` stream supplies current values. It has no commit history, authentication or signature verification. |
| `serve-query`     | Port 14005, two fixed rows and one cursor. Make the new exercise explicit when switching projects.                                                                                                           |
| `signed-posts`    | One local writer. Each run replaces `local/update.cbor`. Only the verifier replaces `local/verified.cbor`, which contains the last accepted snapshot and its head.                                           |

Preserve existing slugs and linked fragments. Read [the docs app guide](../../apps/docs/README.md) before editing. Use `effect-atproto@latest` and the exact Effect peer from the [SDK manifest](../../packages/atproto/package.json). Test the npm tarball built from the release branch outside the workspace. After publication, repeat the install with the published tag.

## Phase 3. Working applications

Each guide has a separate writer and reviewer. C6–C9 share the `bluesky-profile` directory. S4 starts a separate project. S6 adds a timer to the four-file network and restores the original view at the end.

| Brief                                                                   | Deliverable                                                                                                                                                       | Review gate                                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [C6](client.md#c6--find-the-account-behind-a-handle)                    | [Resolve a handle](../../apps/docs/app/content/how-to/resolve-handle.mdx)                                                                                         | Separate syntax, the provider's answer and the DID document's claim.             |
| [C7](client.md#c7--read-the-record-behind-a-post)                       | [Read a repository record](../../apps/docs/app/content/how-to/read-record.mdx)                                                                                    | Diagnose changed and deleted records and a missing PDS entry.                    |
| [C8](client.md#c8--handle-a-missing-account-without-hiding-failures)    | [Handle XRPC errors](../../apps/docs/app/content/how-to/xrpc-errors.mdx)                                                                                          | Only a declared missing account triggers the fallback.                           |
| [C9](client.md#c9--apply-post-changes-to-a-local-view)                  | [Apply post changes to a local view](../../apps/docs/app/content/how-to/apply-posts.mdx)                                                                          | An edit replaces the correct row. A missing block stops the consumer.            |
| [S4](server.md#s4--persist-and-verify-a-repository-update)              | [Persist and verify a repository update](../../apps/docs/app/content/tutorials/verify-update.mdx)                                                                 | A restart preserves the verified state. A failed update leaves it intact.        |
| [S6](server.md#s6--find-the-delay-between-publishing-and-seeing-a-post) | [Trace a local write](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/how-to/trace-write.mdx) | Distinguish time spent waiting for indexing from time until a reader asks again. |

## Phase 4. Recovery and adaptation

[Resume a consumer after a disconnect](../../apps/docs/app/content/how-to/resume-consumer.mdx) stores one post and its checkpoint in `bob.json`. The `resume` replay repeats the saved event. The `changes` replay still starts at sequence 1. Test both when changing [the fixture](../../apps/docs/public/examples/replay.mjs).

[Build a timeline that selects different posts](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/how-to/custom-timeline.mdx) adds `timeline.ts` and `delete.ts` to `signed-posts`. Each view stores its rule, head and rows in one file. A view can rebuild from the latest verified snapshot. The verifier still needs each update in order.

### Reader walkthroughs

Two readers followed the rendered site after the individual guide reviews.

| Path   | First guess                         | Evidence and retest                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client | Reuse `changes` after a disconnect. | A live feed post matched its PDS by URI, CID and text. In the local replay, reopening sequence 2 with `changes` failed at sequence 1. Switching to `resume` repeated 2, then saved the edit at 3. A conflict, a gap and `OutdatedCursor` each preserved 3. A clean retry reached 5 and a restart skipped the duplicate.                                                                      |
| Server | The Relay dropped the edit.         | Searching for `gate 51` showed the AppView had processed the statement. Restoring the filter and restarting the AppView recovered it. The two signed views had equal heads with different rules, then different heads after a missed edit. A failed save preserved the old view. Two rebuilds matched byte for byte. Replaying a verified update failed before replacing the saved snapshot. |

The examples ran on Node 24.24.0 with Effect 4.2.1 and the packed SDK. The migration check used a separate build of `ed5ee971`. When combining the branches, replace the service lookup and `client.subscribe` in `resume.mts` with `XrpcClient.subscribe`, as in the migrated `apply-posts.mts`. Both use the same replay. The signed examples run unchanged.

## Phase 5. Polling and filtering

Three independent agent walkthroughs used the rendered [timeline explanation](https://github.com/lloydrichards/effect-atproto/blob/c4aeaedae670c7826e8638c1bef6923c87e473f6/apps/docs/app/content/explanation/timeline.mdx) with the answers withheld. All three predicted the old text at 100 ms and the edit at either 900 ms or 250 ms. They agreed that moving the second read leaves indexing at 168 ms. We kept the sequence diagram and added a table comparing the PDS, the AppView and Alice's screen. The [polling simulator](server.md#an-optional-experiment-with-polling) remains optional if future readers struggle with that distinction.

The initial question left the filter ambiguous. Does it exclude both versions or only the edit? The revised exercise separates two statements from a question edited into a statement. All three readers predicted the question at 100 ms and its absence at 250 ms before revealing the answer. The native disclosure also works without JavaScript.

## Handoff for every page

1. Give the writer one brief, the current article, the evidence paths and the [audit findings](phase-2-5.md). Use technical-writing and Unslop. Preserve one Diátaxis purpose per page. State the project, filenames and start and stop commands. Include a visible result and one change the reader can predict.
2. Give a different reviewer only the rendered URL, reader goal and starting state. After their first attempt, supply the review cases and implementation evidence. Ask for the first unclear sentence, observed output, severity and a proposed correction. Retest each blocker.
3. The integrator owns navigation, shared components, fixture coordination and links. Keep the API reference generated. Use Impeccable for UI work. Verify focus, copying, direct URLs, mobile navigation and both themes.
4. Run `bun run check`, `bun run format:check` and `bun run docs:check` from the root. Test commands in a clean external project with the release tarball. Report test versions, changed inputs, observed failures and anything that still needs a live provider. Commit each phase separately and review on Tailscale.
