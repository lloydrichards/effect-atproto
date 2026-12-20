# Two-PDS showcase with Docker Compose

Use this stack to present signed writes on two disposable accounts. Visitors can read the combined timeline. Only an operator with container access can publish. For interactive browser sign-in, use the [local Alchemy stack](alchemy.md).

## Start from the repository root

Install the pinned Bun version, Docker with Compose v2 or later and Bash. The smoke test also uses curl and jq. On a host with rootless Podman and an inaccessible Docker daemon, first run `export DEMO_ENGINE=podman`. This keeps the Docker Compose CLI, builds locally with Podman and uses a temporary private API socket per command. Use the same engine for all commands.

```sh
bun install --frozen-lockfile
bun run demo up
bun run demo ps
bun run demo alice create "Hello from Alice"
bun run demo bob create "Hello from Bob"
```

Open [the viewer](http://127.0.0.1:18080). Each presenter command returns a receipt with its record key, AT URI and CID. The browser polls the AppView once per second for the first page. Use the same account and its returned key for edits and deletes.

```sh
bun run demo alice list
bun run demo alice edit "$RKEY" "A corrected post"
bun run demo alice delete "$RKEY"
bun run demo logs --tail 30 relay appview
```

Set `DEMO_PORT` before startup and keep it set for tests if port 18080 is busy. The launcher generates `.env.demo.local` with exclusive creation and mode 0600 on the first run. Each PDS receives a different private key and token. The Relay receives only public pins. Keep the file with the four data volumes. Losing it prevents reopening the repositories. Keep local copies of secrets out of Git, browser build arguments, logs and screenshots. Avoid printing interpolated Compose configuration.

## Boundaries and checks

| Service         | Internal address                         | Role and storage                                                                                                                                    |
| --------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| pds-a and pds-b | `http://pds-a:9001`, `http://pds-b:9001` | One fixed test DID per PDS. The `alice` and `bob` volumes store SQLite snapshots and event logs.                                                    |
| relay           | `http://relay:9003`                      | Verifies both upstreams using pinned public keys. The `relay` volume stores verified heads, source cursors and combined history.                    |
| appview         | `http://appview:9004`                    | Indexes signed text posts. The `index` volume stores posts and the Relay checkpoint.                                                                |
| viewer          | HTTP on port 8080                        | Serves prerendered Effect UI, static assets, `GET /health` and `GET /xrpc/com.example.appview.getTimeline`. Only `cursor` and `limit` pass through. |

The Relay opens two private WebSockets and the AppView opens one to the Relay, all on `/xrpc/com.atproto.sync.subscribeRepos`. Keep those connections internal. The viewer uses the browser's origin and needs only HTTP behind the TLS terminator. It forwards no authorization headers, cookies or arbitrary upstream destinations. The OAuth issuers, Vite server and telemetry stack stay off. The private PDS binding requires `PDS_PRIVATE_DEMO=true` and token mode. Never publish a PDS port.

The [base configuration](../../compose.yaml) publishes no host ports. The [local override](../../compose.override.yaml) binds only the viewer to loopback. Each service runs as the Bun user with a read-only root filesystem, a one-CPU limit and 384 MiB memory limit. Budget up to five CPUs and 1920 MiB for the containers plus headroom for the OS and image build. Measure actual usage during rehearsal. Single replicas own the SQLite volumes.

```sh
bun run demo smoke
bun run --cwd apps/client playwright install chromium
DEMO_VIEWER_TEST=1 bun run --cwd apps/client test:integration -t "hydrates the read-only Compose viewer"
```

The smoke test creates two temporary posts, compares timeline URIs and CIDs, edits one, deletes both and checks that public write, admin, file and WebSocket requests fail. It leaves the signed history intact. The Chromium test uses OpenSSL and a disposable local TLS proxy to check hydration, same-origin reads, a mobile viewport and browser errors. Health checks alone only show HTTP availability. Confirm a fresh write appears to check ingestion.

## Restart, rollback and reset

1. Keep a receipt from each account. Stop with `bun run demo stop` and start with `bun run demo up`. Compare the original URIs and CIDs, then run `bun run demo smoke` to prove ingestion resumed. For an ordinary shutdown, `bun run demo down` retains the volumes.
2. Before an upgrade, record the last working Git revision, stop all services, and take a consistent backup of all four volumes and matching credentials. Avoid overlapping writers. To roll back, redeploy that revision against the same volume set and keys. Restore the matched backup first if a schema or event format changed. Verify the saved receipts and repeat the smoke test. Never restore just the Relay under a newer index.
3. For a **destructive local reset**, verify the project with `bun run demo ps`. Run `bun run demo down --volumes` only for disposable data. Keep the credentials to reuse the two test identities, or securely archive the old file and let the launcher generate fresh credentials. Start again and create one post per account.

## Coolify staging is on hold

**Keep this demo local.** Do not enter signing keys or tokens in Coolify's application-wide environment. In v4.7.13, the standard Git Compose deployment [adds the shared environment file to the services](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/app/Jobs/ApplicationDeploymentJob.php#L1066-L1107). The [Compose parser](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/bootstrap/helpers/parsers.php#L2056-L2058) also joins the services to a common network [reachable by the proxy](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/app/Jobs/ApplicationDeploymentJob.php#L1036-L1051). This can expose both accounts' credentials to the viewer and let the proxy reach private services.

Before publishing deployment steps, test a candidate configuration such as Raw Compose on the intended Coolify version. Check isolation in two stages.

1. **Render only.** Use six distinct marker strings for the keys, public pins and tokens. Inspect the generated Compose configuration, build arguments, injected environment files, mounts and networks. Stop if any value reaches an unintended service.
2. **Runtime rehearsal.** The PDS and Relay validate keys at startup. To test the WebSockets, run `bun tools/demo/setup.mjs` in a fresh local checkout with dependencies installed. Use its two disposable signing keys, matching public pins and distinct write tokens with empty test volumes. Supply private values only through a service-specific mechanism. Inspect the running containers and actual network memberships without logging credentials. Discard the test credentials and volumes together after rehearsal.

Require all of the following before staging.

- Each PDS receives only its own signing key and token. The Relay receives the public pins. No private values reach the build, Relay, AppView, viewer, browser assets or logs.
- Only the viewer joins the proxy network, on HTTP port 8080. The proxy cannot reach either PDS, the Relay or the AppView. No host ports or local override are present. The three private WebSocket subscriptions work.
- Each SQLite volume has a single owner and one replica. Stop the old instance before starting a replacement. Rehearse restart and rollback with the matching volumes and credentials.

A future staging check must verify HTTPS, same-origin timeline reads and desktop and mobile hydration. Confirm that public writes return 405, requests for `/.env`, `/admin` and `/oauth/authorize` return 404, and public WebSocket upgrades fail. Compare presenter receipts from both accounts with the timeline, then test editing, deletion and continued indexing after restart.

This is an isolated demonstration with synthetic identities. Public federation, moderation and multi-tenant hosting remain outside the demo.
