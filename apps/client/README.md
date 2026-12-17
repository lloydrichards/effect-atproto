# Frontend

Effect UI frontend using Vite. The current page links to the local AppView and PDS health endpoints. Vite prerenders the same component for the production build.

## Run

From the [installed workspace](../../README.md#run-locally), run `bun run dev` here and open [http://127.0.0.1:3000](http://127.0.0.1:3000). Run the root development command to start the servers too. To change an origin, copy [.env.example](.env.example) to `.env`, edit its `VITE_*` values, and restart Vite. Those values reach the browser.

Run `bun run build` to write the static site to `dist/`, or `bun run preview` to serve that build.

## Protocol integration

`src/app.ts` owns the page. The [two-PDS demo](../../.docs/research/atproto/two-pds-proof-of-concept.md) will add account-scoped publishing to the account’s PDS through the shared session client, and timeline reads against the AppView through the explicit-origin XRPC client. Repository events reach the timeline through the Relay and AppView.
