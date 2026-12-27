# Frontend

Use the Effect UI composer to publish as either local test account. The browser sends the write to that account's PDS and reads both accounts' posts from the AppView as it indexes the Relay stream.

## Run the two-PDS demo

From the workspace root, run `bun run dev` and open [the frontend](http://127.0.0.1:13000). Choose **alice.test**, select **Sign in**, and use `PDS_A_PASSWORD` from `.alchemy/local.env`. Approve access, then publish a post. Repeat for **bob.test** with `PDS_B_PASSWORD`.

The composer confirms when the PDS accepts a write. The timeline refreshes automatically and shows a post after the Relay verifies it and the AppView indexes it. Select **Load older posts** to extend the view with the next page. Use **Edit post** or **Delete post** on a post by the signed-in account. Editing preserves its creation time. If the PDS reports that the post changed since you opened it, cancel and reopen it from the refreshed timeline. Sign in again to grant write access if your saved session only permits publishing.

The browser looks up each handle through the configured PDS and follows the account’s DID document to its OAuth metadata. The [Alchemy guide](../../.docs/agents/alchemy.md) lists the default ports.

The browser OAuth client saves sessions in IndexedDB so you can switch back to an account without entering its password again. The loopback issuers keep their authorization state in memory. Sign in again after an issuer restart. Keep passwords and signing keys in the PDS environment. Vite's `VITE_*` settings are public.

## Run through a forwarded preview

For a Codex preview, start the stack with `VITE_PREVIEW_CALLBACK=http://127.0.0.1:13000 bun run dev` and forward only the Vite port. If you set `STACK_PORT`, use that port in the callback and the forwarder.

The browser uses the preview's HTTP loopback or hosted HTTPS origin for both issuer pages, OAuth exchanges, PDS writes, and timeline reads. Vite forwards those requests to the configured loopback services. OAuth still uses the registered loopback callback URI and the PDS-specific DPoP proof. This mode runs with Vite dev and the two local demo issuers.

## Build and test

From the root, run `bun run vp run --filter @repo/client... build` to build the client and its dependencies. Run `bun run --cwd apps/client preview` to serve the prerendered page from `apps/client/dist/`.

Install the pinned Chromium version with `bun run --cwd apps/client playwright install chromium`. Have `openssl` on your path for the HTTPS fixture. Then run `bun run --cwd apps/client test` from the root. Chromium signs into both issuers, publishes with DPoP, and verifies edits and deletes on the combined timeline. The HTTP and HTTPS forwarded cases check that all browser requests stay on the preview origin.

The default suite also builds the read-only viewer in a temporary directory. Chromium uses controlled timeline responses to check enlarged text, service selection in forced colors, and an open record through a failed refresh, recovery and edit. To run just these tests without Docker, use `bun run --cwd apps/client test -t "read-only viewer"` from the root. The separate [Compose check](../../.docs/agents/compose.md#boundaries-and-checks) exercises the running gateway over HTTPS.

See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md#browser-implementation-slice) for the complete write and read paths.

## Follow a Create post trace

Start Stack Effect's local Grafana and OpenTelemetry stack with Docker Compose, then start the demo with tracing enabled. Run both commands from the workspace root.

```sh
bun run telemetry:up
bun run dev:telemetry
```

Open the [frontend](http://127.0.0.1:13000), sign in, and publish a post. Select **View trace** on the composer receipt to jump to **Activity**. The summary shows when the write was accepted, indexed, and visible in the browser's timeline, along with the largest measured interval when a timing path is available.

Expand **Inspect spans** to see OpenTelemetry spans on a shared ruler and access the trace ID. Use **Zoom to timeline read** to inspect the matching read and **Reset zoom** to restore the full trace. Select a span to inspect its timing, IDs, status, and attributes. Use **Inspect parent span** to follow a recorded parent.

Search span names or recorded attributes, pick an available service, or turn on **Errors only** to find actionable errors. The waterfall marks expected DPoP nonce challenges and the inspector retains their reported OpenTelemetry status. Filters combine within the current zoom. Matching rows keep their recorded ancestor spans visible and use the same time ruler.

Open **Critical path** inside **Inspect spans** for the timing breakdown through the PDS, Relay, AppView, and browser. The wait runs from the AppView index transaction completing to the start of the matching read. If the read overlaps indexing, its interval starts at the index commit. Handoff rows show elapsed gaps between recorded operations. The gateway estimates the clock offset from HTTP request windows. Span durations and the timestamps stored in Tempo remain intact.

[Grafana Explore](http://127.0.0.1:3300/explore) can open the trace by ID using the Tempo data source. The browser sends the write context in the HTTP request. The local demo shares a short-lived SQLite store keyed by commit CID so the Relay and AppView can use their producer's span as a parent when consuming the signed commit. When a normal browser timeline read returns a post URI and CID matching the write receipt, the observation span links the publish trace to that read's browser and AppView trace. A single poll can serve several posts. The Collector and the Tempo query API listen on loopback ports 4318 and 3200. The browser sends and reads traces through the frontend origin, including in a forwarded preview.

Stop `dev:telemetry` before running the browser suite. Leave the telemetry stack running so the browser tests can reach the Collector and Tempo.

```sh
POST_TRACE_TEST=1 bun run --cwd apps/client test
```

Run `bun run telemetry:down` to stop the telemetry stack. The Compose volume retains captured spans for the next run.

## Production viewer

The [Compose showcase](../../.docs/agents/compose.md) builds with `VITE_READ_ONLY=1`. The viewer omits the composer, skips browser OAuth initialization and queries the same-origin timeline. The public gateway only forwards timeline reads. Use the guide's HTTPS test against the running Compose stack after changes to routing or session initialization.

Use **Pause updates** to keep the visible posts and open records in place while you compare them. **Resume updates** fetches the latest timeline. If a post disappears while its record control has keyboard focus, focus returns to the timeline heading.

### Explore a recorded trace

Select **Replay** to follow Alice’s post through the diagram and waterfall. Each step highlights one service and one row. Playback slows the sequence down for readability and keeps the original OpenTelemetry timings on screen. Select **Stop**, a service or a span to take over. The diagram also animates its connectors briefly on hover or keyboard focus. With reduced motion enabled, captions and highlights still advance while the connectors stay still.

Select **Inspect spans** to explore the five recorded spans at your own pace. The browser publishes to PDS A, the Relay verifies and stores the commit, AppView indexes the post and the browser reads the updated timeline. The dashed bar shows the time between indexing and the next poll. It is calculated from the recording and represents waiting time.

Select a service in the diagram and follow **Go to spans** to highlight its work in the waterfall. Bob’s PDS was independent of this write. Select a span to see its operation name and start and end times, then **Show in diagram** to find its service. The [local composer](#follow-a-create-post-trace) has the full span inspector, search and filters.

The [recording](src/RecordedTrace.ts) comes from a successful local two-PDS browser test run with a synthetic Alice account. It includes the publish trace and the first matching timeline poll. The trace uses relative timings and an estimated clock offset. The live timeline below it reads the deployed AppView independently.

To refresh the recording, capture the completed `/__telemetry/post/<traceId>` response from the [local composer](#follow-a-create-post-trace). Check that the critical path is complete and review the span attributes before committing. Keep the relative observation time, omit the absolute `app.timeline.observed_at` attribute, and exclude post text, credentials and raw telemetry exports. The viewer bundles this data and makes no telemetry requests.

### Present a live edit

Use the [Compose presenter](../../.docs/agents/compose.md) from a private terminal. Share only the viewer window. The two accounts are synthetic, and the diagram shows how the services connect. The posts and record identifiers come from the running AppView.

1. Select **Alice** and publish a short post from her PDS. Expand **Inspect record** and compare the AT URI and CID with the presenter receipt.
2. Publish from **Bob**. Both posts appear in one timeline even though each server has its own signing key. Select **Relay**, then open **Verify.ts** to show how a failed check becomes a typed error.
3. Select **AppView** and follow the link to the Effect Schema decoder. Leave Alice’s record open, then edit her post using the record key from the first receipt. The AT URI stays the same and the CID changes.
4. Delete the two rehearsal posts using their respective record keys. The [Effect UI query](src/Timeline.ts) refreshes the timeline without a page reload.
