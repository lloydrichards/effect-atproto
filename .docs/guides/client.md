# Client writing and review assignments

Use one [handoff](README.md#handoff-for-every-page) per heading. Paths in headings are relative to `apps/docs/app/content/` and include the proposed slug. Keep the reference unchanged. For evidence, SDK source and tests live under `packages/atproto/{src,test}`. Confirm the installed version before using workspace symbols in an npm lesson.

## C1 · Read a public profile

Rewrite `tutorials/profile.mdx`. A TypeScript developer with Node 24+ and npm gets a handle and DID without signing in. Use a new `bluesky-profile` project. Pin `effect-atproto@0.1.1` and `effect@4.2.0` with `--save-exact`.

**Writer** keeps one copyable `profile.mts`. First show what the request asks the Bluesky AppView to do and a shortened reply. Give a DID its purpose. You can keep following the same account when its handle changes. Use the existing two fields. Pair the code with this explanation, then let the reader try another actor.

> `Xrpc.query` describes the request. It gives the operation a name and says which fields the client expects back. Creating that description sends nothing.
>
> Inside `Effect.gen`, `yield* XrpcClient` asks for the client. `yield* client.query(getProfile, { origin, params })` uses it. The origin picks the server. The `actor` parameter picks the account.
>
> `Layer.provide` connects the client to Fetch. `Effect.provide` gives the program that client. `Effect.runPromise` starts the program and lets Node wait for the result.

Show `GET /xrpc/app.bsky.actor.getProfile?actor=bsky.app` and why omitting the final execution line produces no output. Link C4 for the full round trip and C2 for posts. If the request fails, give an expected example marked as recorded and one check for the origin.

**Reviewer** runs the program from an empty directory. Substitute the returned DID, then a second account. Predict what happens if the server returns JSON without `did`. Verify against a fixture. The lesson passes when the reader can locate the network call and explain why the missing field is detected.

**Evidence** · Current profile MDX, SDK `README.md`, `Xrpc.ts`, `XrpcClient.ts` and `XrpcClient.test.ts`. The [release test](audit.md#what-we-tested) covers the original two-field program.

## C2 · Fetch recent posts

Rewrite `tutorials/feed.mdx`. Own `apps/docs/app/examples/feed.ts` and the feed panel's text in `components/bluesky-feed.tsx`. Anyone can try the panel. C1's npm directory is enough to run the code.

**Writer** explains that opening the page sends a public request. Use the inspector to find actor, filter and maximum count. Walk one result from `feed[0]` through `post.record.text`. Define the AT URI as the record address and CID as the identifier for its content. Let the reader change `limit` to 1 and compare a fresh response. Explain that later posts require another read. This example discards any page cursor.

Keep one source for the panel and copied module. In the new tutorial project, run `npm pkg set type=module` before copying `feed.ts` beside `run.mts`. Keep the `./feed.ts` import so the reader and the site's virtual example checker resolve the same file. Explain the module setting before the command. Keep browser options and the eight-second timeout in a short aside. Use the [state copy](audit.md#copy-around-the-articles). Link a real URI to C7 and future changes to C3.

**Reviewer** starts with C1's default npm project. Run the two files, change the limit, then test a valid empty feed, delayed response, invalid shape, initial failure, successful retry and failed refresh in the panel. Can readers distinguish fictional posts, stale results and no posts? Can they identify which button actually sends a request?

**Evidence** · `apps/docs/app/examples/feed.ts`, `apps/docs/app/components/bluesky-feed.tsx` and `apps/docs/test/Site.test.ts`.

## C3 · Follow repository changes and stop

Add `tutorials/subscribe.mdx`. An event consumer with Node and the C1 package pair prints one decoded event, then the process exits. Include setup for direct entry. No sign-in or full stack required for the default exercise.

**Writer** owns the offline fixture at `apps/docs/public/examples/replay.mjs` shared with C9 and C10. Provide a loopback WebSocket source with a one-event preset and an idle case. For later exercises, include two synthetic DIDs, CAR-backed creates and updates, a hidden edit and a delete. Include a separate broken-block case. Keep fixture generation separate from reader setup. These samples simulate the Relay's output, bypassing live verification. Print the origin and label the replay. Keep setup to one tested command or provide a tiny downloadable example with its dependencies. Include one optional real connection to a named, tested provider that supports `com.atproto.sync.subscribeRepos`, with its own limits. S1's Relay is a controlled live alternative. The public Bluesky AppView in C1 serves a different job.

Show the same client layer, `Socket.layerWebSocketConstructorGlobal`, `client.subscribe(Sync.subscribeRepos, { origin, params: {} })`, a consuming operation such as `Stream.runForEach` with `Stream.take(events, 1)` and a finite timeout on the run. Use an HTTP(S) origin. The SDK constructs the WebSocket URL. Read `_tag` before touching `payload.seq`. Print the operation path on a commit, and explain why the payload contains more than text. An informational event may arrive first. Avoid promising a post. Let readers change the count, predict the idle result, then try a local edit after connecting.

Then replay changes from both accounts. After narrowing to a commit, filter on `payload.repo` for one DID and then take one matching event. Keep the timeout. Explain that this filters locally and leaves the incoming traffic unchanged.

**Reviewer** tests a fresh npm project, one commit, `#info` without a sequence, silence and a closed socket. Assert finite exit and cleanup. Explain why iterating `Repo.streamRecords` can finish after reading existing pages and why a subscription can keep waiting.

**Evidence** · `Sync.ts`, `XrpcClient.ts`, `Sync.test.ts`, `XrpcSubscription.test.ts`, [demo Relay](../../apps/relay/README.md). A bounded client type-checks against the release. Building and testing the fixture is part of this assignment.

## C4 · How a client and server share a query

Rewrite `explanation/xrpc.mdx`. Explain the roles to someone who ran C1 or saw a handler in server code. No setup required.

**Writer** follows one profile request from the local description through encoding, GET, JSON and schema decoding. Contrast a valid empty response where permitted with a response that fails decoding. Then use the local timeline to show the server side. `limit: 10` becomes URL text and arrives as a number at the handler. The browser passes an empty parameter object for its first page. The SDK applies the default and sends `limit=30`. Keep `InvalidCursor` as a failure declared by the endpoint. Label the host separate from the operation. Avoid implying the public Bluesky server imports this SDK.

| If readers point at                 | They should be able to say                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `Xrpc.query(...)`                   | Defines the contract for a GET.                                              |
| `Identity.resolveHandle`            | A ready-made query descriptor in the checkout.                               |
| `Repo.getRecord(schema)`            | Builds a descriptor using my record's shape.                                 |
| `client.query(descriptor, options)` | Returns an Effect that sends a request and decodes the reply when run.       |
| `resolver.resolveHandle(handle)`    | Uses the identity service to check the mapping and the document's claim.     |
| `XrpcServer.handlers(group, build)` | On the server, a builder binds an operation to the function that answers it. |

Use an annotated request and reply in the article. Keep the table as a writer's checklist. Link C5 for selecting an operation and S3 for building the handler.

**Reviewer** changes only the host, then only the actor. Predict what the server can know in each case. Point to where decoding occurs on each side and who decides whether the cursor is acceptable.

**Evidence** · `XrpcGroup.ts`, `XrpcServer.ts`, [timeline contract](../../packages/domain/src/Timeline.ts), [browser call](../../apps/client/src/Timeline.ts) and [actual handle handler](../../apps/pds/src/pds/LocalOAuth.ts#L184).

## C5 · Find and call an operation

Add `how-to/find-operation.mdx`. A developer has a task such as “list this account's records” and needs a supported operation, inputs and host. Use G2 for the workspace example.

**Writer** walks from that goal to `com.atproto.repo.listRecords`. Show where to find the provider's Lexicon, the document that defines the operation. Locate the full name, kind, required parameters, output and errors. Search the SDK exports or use **Search all symbols** to find `Repo.listRecords`. Supply a record schema, choose the account's PDS and read one small page. Show where to check host support. If a cursor is returned, pass it unchanged for the next page. Stop when the reply omits it.

Explain the choice at the moment it matters. `client.query` reads with GET. `client.procedure` submits input with POST and may need an authenticated session. `client.subscribe` produces an Effect Stream over WebSocket. Give one endpoint and suitable host for each. For a missing SDK export, use C1's `app.bsky.actor.getProfile` as the example of creating a descriptor from a published contract. A name or valid descriptor alone cannot confirm a host serves it.

**Reviewer** starts with `com.atproto.identity.resolveHandle` and repeats the discovery without copied code. Then choose how to submit a write and how to observe a change. Identify what to check if an endpoint returns HTML.

**Evidence** · `packages/atproto/lexicons/com.atproto.repo.listRecords.json`, `index.ts`, `Repo.ts`, `XrpcSession.ts`, [host tests](../../test/reference-pds/README.md).

## C6 · Find the account behind a handle

Rewrite `how-to/resolve-handle.mdx` using G2. Return a DID for later requests and say exactly when it is reasonable to trust the result.

**Writer** starts with a handle copied from a profile. Strip the display `@`. Move the local `Syntax.AtIdentifier` check here as optional input diagnosis. Reuse the same call shape as C1, now with `Identity.resolveHandle` and `params.handle`. Print the DID. Keep `#query-a-provider` reachable. Link to C8 for a host that does not know the handle.

Give reverse checking its own optional heading. The injected `lookupHandle` supplies a pair from the provider. The resolver fetches the DID document and checks the first valid handle claim in `alsoKnownAs`. Explain the default HTTPS lookup and why this example supplies a value. Show what `handle-mismatch` means. Do not imply a pasted value freshly verifies domain control.

**Reviewer** tests a display handle, a valid-looking unknown name and a fixture with a mismatched claim. Describe what each of the three stages establishes and which data came from the provider.

**Evidence** · `Identity.ts`, `Syntax.ts`, `Identity.test.ts` and [local handler](../../apps/pds/src/pds/LocalOAuth.ts#L184).

## C7 · Read the record behind a post

Rewrite `how-to/read-record.mdx`. Use G2 and a real post address from C2. Provide an offline worked response for readers without one.

**Writer** puts an example URI next to its three inputs. In `at://<DID>/app.bsky.feed.post/<key>` the DID supplies `repo`, the middle component supplies `collection` and the final component supplies `rkey`. Use a DID-based address for this example. Resolve the DID document and select the PDS with `Identity.pdsOrigin`. Handle `None`. Use `Repo.getRecord` with the literal post type and text schema. Query the PDS and compare `uri`, optional `cid` and `value.text` with the earlier feed view.

Show how an edit, deletion or stale index affects the comparison. For `RecordNotFound` check host, DID, collection and key. Use `Repo.listRecords` to discover a key. Keep the profile's `self` as a counterexample. A sample address from the feed fallback cannot be resolved.

**Reviewer** replaces the example with a second post. Test a missing PDS entry, a wrong key, and a newer version at the same address. Explain the difference between the AppView result and the PDS record.

**Evidence** · `Repo.ts`, `Identity.ts`, `Repo.test.ts` and `packages/domain/src/Post.ts`.

## C8 · Handle a missing account without hiding failures

Rewrite `how-to/xrpc-errors.mdx` using G2 and S1's OAuth-enabled local servers. A caller should handle only a provider's declared miss.

**Writer** shows the smallest change to C6 in the same `Effect.gen` style. Match `XrpcRemoteError`, then `Declared` and `HandleNotFound`. Propagate all other failures. Query `bob.test` on 13001. Expect “This server does not know that handle.” Repeat on 13002 for a DID. Adapt both ports if the local base changed. Keep one diagnostic action for each request, transport, remote and response error. Before retrying a write, check whether it took effect.

**Reviewer** supplies an unreachable host, a declared 400, an unexpected code, HTML at the same failure status and malformed success JSON. Only one result should trigger the missing-handle branch. Ask why the first server's response tells us nothing about Bob's existence elsewhere.

**Evidence** · `XrpcClient.test.ts`, `XrpcClient.ts` and `apps/pds/src/pds/LocalOAuth.ts`. Run the five cases with controlled responses and verify both local ports. Publish the comparison as text.

## C9 · Apply post changes to a local view

Add `how-to/apply-posts.mdx`. Use G2 and C3's fixtures. Produce rows keyed by URI, starting from an empty collection. State that this exercise trusts the local Relay's verified feed.

**Writer** narrows to commits for the chosen DID. Filter operation paths by `app.bsky.feed.post/` and build the URI from the repository DID and path. For creates and updates, locate the operation CID in the CAR, the archive of blocks carried by the commit. Decode the block and validate the expected record. For a delete remove the URI without looking for text. Show the row after each operation. Distinguish an edit that hides a previously visible row from a broken archive that should halt processing. Link C10 before claiming reliable ingestion.

**Reviewer** uses an unrelated operation, a create, a changed CID, a hidden edit, a deletion and a missing block. Explain why parsing a message does not itself verify the repository. Show what a consumer must address before accepting a different source.

**Evidence** · [projection](../../apps/appview/src/Projection.ts), [demo stream contract](../../packages/domain/src/RepoStream.ts), `Car.ts`, `LexCbor.ts` and `apps/appview/test/AppView.test.ts`. The demo restricts commit shapes beyond the general SDK.

## C10 · Resume a consumer after a disconnect

Add `how-to/resume-consumer.mdx` using C9 and the demo Relay's replay rules. Persist a post update and a checkpoint together. Preserve the old view if recovery fails.

**Writer** distinguishes the source's sequence, the Relay's own sequence and a timeline page cursor. Store a checkpoint per source with enough information to recognize the saved event. Apply the DID and collection filters to the view. Keep the full sequence of events for deciding which checkpoint to save, including events that leave the view unchanged. Recreate the subscription after a transient disconnect. Check the inclusive replay boundary used by this Relay before applying the next change. Explain commit CID comparison, account and sync boundaries and unsequenced `#info`. The demo Relay handles identity hints upstream. Other providers may send them to consumers.

Demonstrate a failed transaction and restart. Treat `OutdatedCursor` or a changed boundary as a reason to stop and reconcile. Rebuild the demo index in a fresh database only when complete replay is available. A different provider may require snapshot recovery. Do not claim every host keeps the same history or resumes inclusively.

**Reviewer** interrupts before and after commit. Check a matching replay, duplicate after the boundary, changed boundary, expired cursor and an informational message. Show no skipped change, duplicate visible row or checkpoint advanced past a failed write.

**Evidence** · [AppView consumer](../../apps/appview/src/AppView.ts), [store](../../apps/appview/src/Store.ts), [mixed replay tests](../../apps/appview/test/mixed-replay.ts) and [Relay replay rules](../../apps/relay/README.md).
