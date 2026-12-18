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

Run `bun run --cwd apps/client build` to prerender the page into `apps/client/dist/`, or `bun run --cwd apps/client preview` to serve that build.

Install the pinned Chromium version with `bun run --cwd apps/client playwright install chromium`. Have `openssl` on your path for the HTTPS fixture. Then run `bun run --cwd apps/client test` from the root. Chromium signs into both issuers, publishes with DPoP, and verifies edits and deletes on the combined timeline. The HTTP and HTTPS forwarded cases check that all browser requests stay on the preview origin.

See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md#browser-implementation-slice) for the complete write and read paths.
