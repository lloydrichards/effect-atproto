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

## Stage on Coolify

1. Create a Git application with the [Docker Compose build pack](https://coolify.io/docs/applications/builds/docker-compose). Use the repository root as base directory and `/compose.yaml` as the Compose location. Review the parsed configuration. Omit the local override and host port mappings.
2. Generate a **fresh** set of six values in a separate trusted checkout with `bun tools/demo/setup.mjs`. Enter `DEMO_A_KEY`, `DEMO_A_PUBLIC`, `DEMO_A_TOKEN` and the three corresponding `DEMO_B_*` values as runtime configuration. Check that the two public pins match their signing keys. Keep private values scoped to the appropriate PDS. Verify the platform does not inject these values into other services or builds.
3. Assign only the viewer an HTTPS domain targeting internal HTTP port 8080. Verify that the proxy reaches the viewer, the private service names resolve, persistent volumes are mounted and the private services have no public routes. Avoid shared networks with unrelated workloads. Keep one replica per service and use stop-before-start deployments.
4. Verify the public certificate and open the viewer on desktop and mobile. Check that only same-origin assets and the timeline are requested. A POST to `/xrpc/com.atproto.repo.createRecord` should return 405, and GET requests to `/.env`, `/admin` and `/oauth/authorize` should return 404. Check that public WebSocket upgrades fail.
5. In each private PDS terminal run `bun presenter.mjs create "Staging check"`. Compare both receipts with the public timeline. Exercise `bun presenter.mjs edit "$RKEY" "Revised"` and `bun presenter.mjs delete "$RKEY"`. Restart, verify continued indexing and rehearse rollback before announcing the URL. Inspect assets and service logs for accidental credentials. Keep trace export disabled.

This is an isolated demonstration with synthetic identities. Public federation, moderation and multi-tenant hosting remain outside the demo.
