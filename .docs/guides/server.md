# Server writing and review assignments

Start with the [standalone setup](README.md#standalone-examples-for-the-sdk-release). The checkout-specific instructions below describe the original demo and are superseded for reader-facing guides.

Use the [handoff](README.md#handoff-for-every-page) for each assignment. Page paths are relative to `apps/docs/app/content/`. Keep Bob's edit as the running example. Alice's recorded publish provides a separate, labeled timing example. All services in these exercises run locally.

**Draw the boundary early.** This project demonstrates two known accounts, a Relay with configured sources and an AppView that indexes selected posts. A developer can build on the SDK without deploying all three services. Someone offering a public service still needs to plan for account provisioning, identity and key changes, discovery, interoperability, abuse and moderation, operation and recovery. Avoid promising a production PDS or public federation from the demo commands.

## S1 · Publish from two servers to one timeline

Rewrite `tutorials/stack.mdx`. Start with G2's checkout requirements. A reader publishes as Alice and Bob, then proves who owns Bob's edited record. Keep existing links to `#start-the-servers` and `#publish-as-alice`.

**Writer** gives a short map before startup. The browser writes to the signed-in account's personal data server. A Relay follows both servers and verifies updates. An AppView uses the updates to build the timeline the browser reads. Include a link to the read-only viewer for people who only want to observe.

Use `bun run dev` from the root. Explain which terminal remains open. Locate the passwords by variable name in `.alchemy/local.env` and keep the file private. Describe the issuer's role in sign-in. Warn that existing demo databases retain posts. Use distinctive text for this run. When changing accounts, predict which posts Bob can edit.

Have the reader compare the PDS and AppView responses in another terminal. These are candidate probes for the default root stack. Verify them on the target revision before publication.

```sh
curl 'http://127.0.0.1:13002/xrpc/com.atproto.repo.listRecords?repo=bob.test&collection=app.bsky.feed.post'
curl 'http://127.0.0.1:13004/xrpc/com.example.appview.getTimeline?limit=10'
```

Find Bob's URI and CID before and after changing his text. Explain why the URI stays fixed. Use the JSON for the CID. The local composer shows the URI. The viewer's **Inspect record** belongs to a different running system. If the post falls off the first page, follow the cursor. Mention the wait for indexing and polling. Point to S2, offer S3 or C3 while the stack is running, and show how to stop.

**Reviewer** repeats the exercise with previous data present. Ask for Bob's repository on port 13001 and verify `InvalidRequest`. Show that Bob's PDS still answers. Explain which services a second author adds in this demo, and why Alice's PDS never needs to store Bob's post.

**Evidence** · [Alchemy configuration](../../alchemy.run.ts#L131), [root workflow](../agents/alchemy.md), [PDS ownership check](../../apps/pds/src/pds/Routes.ts#L42), [timeline UI](../../apps/client/src/Timeline.ts), [authenticated procedure calls](../../apps/client/src/BrowserLogin.ts#L534).

## S2 · Why an accepted post can be missing from a timeline

Rewrite `explanation/timeline.mdx`. Explain one discrepancy without requiring an install. Keep the strong opening. Use one Mermaid diagram with an equivalent paragraph.

**Writer** identifies the authoritative record, the signed repository update, the Relay's verification, the AppView's index and the browser's polling schedule. Show why two accounts can appear together while only one server receives each write. Distinguish the write receipt from a later read. Suggested diagram for the edit follows.

```mermaid
sequenceDiagram
    participant UI as Browser
    participant B as Bob's PDS
    participant R as Relay
    participant V as AppView
    UI->>B: Save edited text
    B->>B: Store record and signed update
    par Reply to Bob
        B-->>UI: Receipt
    and Distribute change
        B-->>R: Repository update
        R-->>V: Verified update
        V->>V: Update index
    end
    UI->>V: A later timeline request
    V-->>UI: Current page of visible posts
```

This shows a possible read after indexing. An earlier poll can miss the edit. Alice's PDS follows its own independent write path into the same Relay. Explain how a page limit, unchanged creation time, account status or the demo's text and label rules can hide a post. A changed record CID differs from a commit CID. Link to C10 for replay rules and S6 for timing.

**Reviewer** hides the diagram and reconstructs the sequence from prose. Can a receipt arrive after propagation has started? Could polling more often fix an omitted post? Which system should a support engineer check if the PDS already has the edit? Test diagram rendering and the text equivalent on a narrow screen.

**Evidence** · [Relay](../../apps/relay/README.md), [AppView](../../apps/appview/README.md), [projection](../../apps/appview/src/Projection.ts) and [overlapping operations](../../apps/client/src/PostCriticalPath.ts#L100).

## S3 · Serve a typed query of your own

Add `tutorials/serve-query.mdx`. A TypeScript developer with G2's checkout builds one small HTTP service from a blank file. No PDS, OAuth or database is required. Use the local AppView package's installed dependencies and a free loopback port.

**Writer** supplies complete files and exact commands. Start with two static timeline entries and a query such as `com.example.demo.listPosts`. Declare a small integer limit, output schema and one failure readers can cause, such as an invalid cursor. Keep an independent namespace. Show where the client and server import the same descriptor.

Build `XrpcGroup.make`, bind the decoded request with `XrpcServer.handlers` and `builder.handle`, then provide the handlers, HTTP router and Bun server. Give each Effect layer one sentence about what it supplies. Show a successful request with curl and a typed client. Change the limit. Reject a cursor inside the handler. Show which invalid parameter fails before reaching the handler. Stop the process.

End by tracing one real call through `getTimeline`, `AppViewStore.timeline` and the browser. Explain what changes when the rows come from a real index. Reserve protected writes and ingestion for S4.

**Reviewer** builds only from the article. Request a single result, submit a bad cursor, then an invalid limit. Show which layer rejects each. Change one output field and demonstrate how the shared contract catches a mismatch. Confirm the examples run outside the root development process.

**Evidence** · [Serve a group](../../packages/atproto/GUIDE.md#serve-a-group), [real contract](../../packages/domain/src/Timeline.ts), [handler](../../apps/appview/src/AppView.ts#L142), [HTTP server](../../apps/appview/src/index.ts), [server tests](../../packages/atproto/test/XrpcServer.test.ts).

## S4 · Assemble a local network one service at a time

Add `tutorials/assemble-network.mdx`. A developer with G2's checkout builds a working local stack using the example service entry points independently. The goal is to replace the root launcher's wiring with choices the reader can explain and change. S3 helps with the code but is optional.

**Writer** keeps one path through the lab. Use the standalone direct HTTP test configuration, disposable local data and a terminal client. Explain the alternative browser OAuth setup at the end. Keep authentication modes separate. Name the working directory, process, expected output and one check for each terminal. Use the service READMEs for commands and verify their composition.

1. Start a single PDS with an isolated database, DID, local signing key and disposable write credential. Demonstrate a protected `createRecord` request and a direct read. Identify the record URI, record CID and the repository event. Test the event stream with C3.
2. Start a Relay with its own database and one binding in `RELAY_SOURCES`. Show where origin, account DID and **public** signing key identifier come from. Keep private credentials inside the local PDS setup. Prove the Relay emits the verified change. Trace the code from source configuration to verification to storage.
3. Supply `APPVIEW_DB` and `RELAY_ORIGIN` to the AppView. Show how SQLite, HTTP, WebSocket and the scoped ingestion worker fit together. Ask `com.example.appview.getTimeline` for the post. A healthy process alone can be serving only `/health`.
4. Add a second author with separate state. Use a fresh Relay and AppView database pair for the changed source configuration. Replay both accounts and confirm that a single query returns two authors. Explain why a restart with unchanged configuration reuses its databases instead.
5. Trace a change through the running services. Stop them in reverse order. Give a restart check and point to S5 for changing the view. Relate each manual choice to `alchemy.run.ts`. For the browser variant name the account issuers, sign-in, exact client origin and configured source origins.

Use this mapping to keep the two launch modes straight. The root stack can move as a unit via `STACK_PORT`. Its default frontend is 13000. Standalone examples use other ports.

| Role            | Root default | Standalone lab                              | Check                                                  |
| --------------- | ------------ | ------------------------------------------- | ------------------------------------------------------ |
| PDS A and B     | 13001, 13002 | 9001, 9002                                  | Read from the correct repository and inspect a change. |
| Relay           | 13003        | 9003                                        | Subscribe and identify each account's update.          |
| AppView         | 13004        | 9004                                        | Read a page of indexed posts.                          |
| Sign-in issuers | 13005, 13006 | Direct HTTP lab uses local test credentials | Explain which client runs the sign-in flow.            |

**Reviewer** starts without `bun run dev`. Prove the first write works before starting the Relay. Leave one author out of the Relay configuration and predict the result. Rebuild with both, restart and check for duplicates. Explain the gaps between this system and hosting a public service. Review the article for private values, accidental public exposure and assumptions about ports or persistent state.

**Evidence** · [PDS setup](../../apps/pds/README.md), [Relay setup](../../apps/relay/README.md), [AppView setup](../../apps/appview/README.md), [local wiring](../../alchemy.run.ts), [source configuration](../../apps/relay/src/Sources.ts), [PDS tests](../../apps/pds/test/Pds.test.ts) and [integration tests](../../apps/appview/test/AppView.test.ts).

## S5 · Build a timeline that selects different posts

Add `how-to/custom-timeline.mdx`. A reader with a running S1 or S4 network and a separate checkout for edits wants a second view of the same repository changes. Explain how a projection turns a change into rows to insert, update or remove.

**Writer** runs a second AppView on a free port such as 14004. Set `PORT`, a fresh absolute `APPVIEW_DB` and `RELAY_ORIGIN` for the active lab. Use `bun run --cwd apps/appview start` from the second checkout's root after G2. Query directly with curl to keep the browser configuration unchanged. Isolate edits from the original file watcher.

Compare the initial views. Make the second view display only posts beginning with `#demo`. Preserve existing checks for blank text, labels and invalid data. An edit that removes the prefix must remove the old entry. Run with a fresh index to apply the rule to historical posts. Explain why the previous checkpoint would otherwise skip that work. Leave original data intact.

**Reviewer** creates a matching and nonmatching post, edits the first out of the view, then deletes it. Confirm the original timeline obeys its own rules. Stop the second process, write again and restart it with its saved database. Compare against a fresh replay. Add a focused policy test to the proposed example and run the AppView tests.

**Evidence** · [index configuration](../../apps/appview/src/index.ts), [visibility rules](../../apps/appview/src/Projection.ts), [atomic updates](../../apps/appview/src/Store.ts), [replay and edit tests](../../apps/appview/test/AppView.test.ts).

## S6 · Find the delay between publishing and seeing a post

Rewrite `how-to/trace-write.mdx`. Help a developer decide whether to investigate the write, ingestion or the browser's next read.

**Writer** introduces a span as one timed operation. Use [the existing viewer replay](https://atproto.lloydrichards.dev/) for a worked diagnosis that needs no Docker. Separate the recorded example from today's timeline and the local exercise. In Alice's recording the index transaction ends around 168 ms, the matching browser read starts at 907 ms and the post appears at 913 ms. About 739 ms passed between indexing and that read. The timestamps use estimated clock alignment. Avoid treating them as performance targets.

For a local trace, specify S1, a running Docker engine and the Compose plugin. Stop the ordinary demo first. Keep the commands for telemetry startup and shutdown. Match **View trace**, **Activity**, **Inspect spans** and **Critical path** to the current UI. Compare the wait with the work of reading. If a matching read exists, zoom in and reset. Explain what remains unknown when spans are missing. Move nonce challenges and Grafana Explore into troubleshooting. A matching read may be in a linked trace with a different ID.

**Reviewer** diagnoses the recording, then a hypothetical case with late indexing and a prompt poll. Repeat without a matching read. Check that the article distinguishes missing evidence from zero duration. Verify the local controls and cleanup with telemetry running.

**Evidence** · [recorded spans](../../apps/client/src/RecordedTrace.ts#L390), [critical path](../../apps/client/src/PostCriticalPath.ts), [viewer and local controls](../../apps/client/README.md).

## An optional experiment with polling

First ask the S2 reader to predict the answer from a static example. Bob saves an edit at time 0. The index changes at 168 ms. A browser reads at 100 ms and again at 900 ms. Which version does each read see? What if the second read occurs at 250 ms?

If readers still conflate acceptance with visibility, give a separate interaction writer ownership of an MDX component in `apps/docs/app/components/`. Keep a preset, step forward, back and reset. At each step show the saved version, indexed version and displayed version in text. Offer an early or late second read. The index time stays fixed. Label these times as simulated. Link to the existing replay for real spans. Borrow the resettable example pattern from Stack Effect's `apps/docs/app/components/blueprint-workbench.tsx`.

The reviewer should see the old version at 100 ms and the new version on the next read in either branch. Require the same answer with JavaScript disabled using a prerendered table. Test keyboard controls, status announcements, reduced motion, both themes and narrow screens. Use existing atoms. Skip a second waterfall, automatic animation and a live socket in the browser.
