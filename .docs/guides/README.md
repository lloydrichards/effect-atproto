# Guide roadmap

**Bob edited his post. Where can Alice read it, and how will her app know it changed?** Follow that question from a public feed to a stored record, then from a local write to an independently built view.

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

| Brief                                                                   | Deliverable                                                                                       | Review gate                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [C6](client.md#c6--find-the-account-behind-a-handle)                    | [Resolve a handle](../../apps/docs/app/content/how-to/resolve-handle.mdx)                         | Separate syntax, the provider's answer and the DID document's claim.             |
| [C7](client.md#c7--read-the-record-behind-a-post)                       | [Read a repository record](../../apps/docs/app/content/how-to/read-record.mdx)                    | Diagnose changed and deleted records and a missing PDS entry.                    |
| [C8](client.md#c8--handle-a-missing-account-without-hiding-failures)    | [Handle XRPC errors](../../apps/docs/app/content/how-to/xrpc-errors.mdx)                          | Only a declared missing account triggers the fallback.                           |
| [C9](client.md#c9--apply-post-changes-to-a-local-view)                  | [Apply post changes to a local view](../../apps/docs/app/content/how-to/apply-posts.mdx)          | An edit replaces the correct row. A missing block stops the consumer.            |
| [S4](server.md#s4--persist-and-verify-a-repository-update)              | [Persist and verify a repository update](../../apps/docs/app/content/tutorials/verify-update.mdx) | A restart preserves the verified state. A failed update leaves it intact.        |
| [S6](server.md#s6--find-the-delay-between-publishing-and-seeing-a-post) | [Trace a local write](../../apps/docs/app/content/how-to/trace-write.mdx)                         | Distinguish time spent waiting for indexing from time until a reader asks again. |

## Remaining phases

### Phase 4. Recovery and adaptation

For [C10](client.md#c10--resume-a-consumer-after-a-disconnect), start with `apply-posts.mts`. In `changes` mode Alice creates a post at sequence 1. Bob creates, edits, clears and deletes his at 2–5. Each new connection starts from the beginning. The replay needs a way to resume before a consumer can demonstrate recovery. Keep the existing modes usable for C3 and C9.

For [S5](server.md#s5--build-a-timeline-that-selects-different-posts), start with `read.ts` and reopen the verified snapshot. Extend `write.ts` to stage a delete. Each view needs its own saved rows and matching repository head. Rebuild a view from the snapshot if it missed an update. A page cursor, a stream sequence number and a repository head identify different things.

After both reviews, ask two new readers to work from the rendered site alone. One follows a real post from feed to PDS, then replays edits for one account across a disconnect. The other restarts a local service, explains why two views disagree and shows where a rejected update stopped. Record the first guess, evidence and retest for each.

### Phase 5. Optional interaction

First give readers the [polling exercise](server.md#an-optional-experiment-with-polling). If they can predict both reads and explain why, keep the diagram and worked example. If they confuse indexing with visibility, prototype the smallest control that lets them change the read time. Recheck with the same task before shipping.

## Handoff for every page

1. Give the writer one brief, the current article, the evidence paths and the [audit findings](phase-2-5.md). Use technical-writing and Unslop. Preserve one Diátaxis purpose per page. State the project, filenames and start and stop commands. Include a visible result and one change the reader can predict.
2. Give a different reviewer only the rendered URL, reader goal and starting state. After their first attempt, supply the review cases and implementation evidence. Ask for the first unclear sentence, observed output, severity and a proposed correction. Retest each blocker.
3. The integrator owns navigation, shared components, fixture coordination and links. Keep the API reference generated. Use Impeccable for UI work. Verify focus, copying, direct URLs, mobile navigation and both themes.
4. Run `bun run check`, `bun run format:check` and `bun run docs:check` from the root. Test commands in a clean external project with the release tarball. Report test versions, changed inputs, observed failures and anything that still needs a live provider. Commit each phase separately and review on Tailscale.
