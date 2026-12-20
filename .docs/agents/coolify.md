# Stage the two-PDS demo on Coolify

Use [compose.coolify.yaml](../../compose.coolify.yaml) with **Raw Compose** on one Docker server. This recipe assumes Caddy Docker Proxy behind a Cloudflare Tunnel that sends HTTP to `coolify-proxy:80`. Visitors use HTTPS. Only the viewer joins the proxy network. The [local Compose guide](compose.md) describes the services, private WebSockets and timeline API.

Compare your deployment with the [live viewer](https://atproto.lloydrichards.dev/) or the [desktop](images/coolify-desktop.png) and [mobile](images/coolify-mobile.png) screenshots. The public viewer has no sign-in form or composer.

## 1. Create a private rehearsal

1. Choose a fresh Coolify application on the target server. Select this Git repository and a branch containing the deployment file. Use the **Docker Compose** build pack, repository root `/` and Compose location `/compose.coolify.yaml`. Disable automatic deployments and pull request previews while rehearsing.
2. In Coolify 4.7.6, open **Advanced → Build & deploy → Docker compose**. Set **Compose deployment** to **Raw (deploy file as-is)** and **Predefined network** to **Isolated network only**. Leave custom start and build commands and Coolify's Domains field empty. The viewer carries its own Caddy labels. Use one replica per service.
3. Confirm the existing Caddy proxy's Docker network with the command below. If it differs from `coolify`, set the non-secret `DEMO_PROXY_NETWORK` variable to that name. Set `DEMO_VIEWER_HOST=atproto.invalid` initially. Use these values at runtime and in the Compose render. No other application variables are needed.
4. Inspect the raw definition before deploying. Expect five services, six named volumes, three internal networks and a single external proxy network on the viewer. There must be no published host ports, shared environment files, credentials, Docker socket mounts or build arguments. Stop if Coolify has added a common network to the private services.
5. Deploy and wait for all five health checks. Compose requests one CPU and 384 MiB per service. If the memory check below returns `false`, Docker discards the memory limits. Monitor host memory during the rehearsal and assess capacity before routing traffic. Leave separate headroom for image builds, the host, proxy and other workloads.

If the build fails with `non-string key in services.viewer.labels: 0`, check that the deployed revision uses a list of `"key=value"` strings for labels. [Coolify 4.7.6 appends metadata](https://github.com/coollabsio/coolify/blob/v4.7.6/app/Models/Application.php#L2507-L2517) even in Raw mode. Appending a numbered entry to a YAML mapping breaks Compose. Redeploy the corrected revision in the same resource to preserve the six volumes.

On the Docker host, use an authorized maintenance session. The following commands assume Docker requires `sudo`.

```sh
sudo docker info --format '{{.MemoryLimit}}'
sudo docker inspect coolify-proxy --format '{{json .NetworkSettings.Networks}}' | jq 'keys'
sudo docker ps --filter label=com.docker.compose.service=viewer \
  --format '{{.Names}} {{.Label "com.docker.compose.project"}}'
```

**Keep all signing keys and write tokens out of Coolify settings.** The standard Git Compose mode can inject a [shared environment file](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/app/Jobs/ApplicationDeploymentJob.php#L1066-L1107) and add the [proxy's network](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/bootstrap/helpers/parsers.php#L2056-L2058) to every service. [Raw mode](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/app/Jobs/ApplicationDeploymentJob.php#L980-L991) uses the repository definition. The deployment job can still [attach the proxy to a resource network](https://github.com/coollabsio/coolify/blob/cd400c4d1364390b203de10fed508b63a067990b/app/Jobs/ApplicationDeploymentJob.php#L1036-L1051). Check actual memberships on every upgrade.

## 2. Verify isolation before routing traffic

Use Bash, Docker Compose v2 or later, jq and curl on the Docker host. Run the checks from the deployed revision. You can copy just the three verification files from a trusted workstation with that revision checked out. Replace `DEPLOY_HOST` with your SSH alias.

```sh
git archive HEAD compose.coolify.yaml tools/demo/check-coolify.sh tools/demo/smoke.sh |
  ssh DEPLOY_HOST 'mkdir -p ~/atproto-check && tar -xf - -C ~/atproto-check'
```

On the Docker host, change to `~/atproto-check` or the checkout root. Set `PROJECT` to the Compose project label identified above. Set `NETWORK` to the actual Caddy ingress network.

```sh
PROJECT=replace-with-compose-project
NETWORK=coolify
sudo env DEMO_PROXY_NETWORK="$NETWORK" DEMO_VIEWER_HOST=atproto.invalid \
  bash tools/demo/check-coolify.sh "$PROJECT" coolify-proxy
```

The audit compares the running services with the rendered Compose file. It checks health, volume ownership, read-only pin mounts, labels, network separation, credential file permissions and host ports. Each PDS checks the built frontend and the last 1,000 log lines from each demo service for its own private key and write token. The keys and tokens stay inside their respective PDS containers.

The audit also rejects `OTEL_*` and `POST_TRACE_*` settings in the container environment. Leave them unset to keep server trace export off. The [client build](../../apps/client/vite.config.ts) enables tracing only on the development server.

If an audit fails, keep the reserved hostname, stop the deployment and correct the configuration. Avoid fixing name resolution by joining the private services to the proxy network. If an identity was exposed, start over with fresh disposable identities and volumes.

## 3. Enable the viewer and check HTTPS

1. Choose a new hostname covered by the existing tunnel and DNS. Require HTTPS at the edge. Ensure the origin receives the original Host header and HTTP on port 80. Keep the viewer and its timeline out of cache rules that override `Cache-Control: no-store`.
2. Change only `DEMO_VIEWER_HOST` to the bare hostname, such as `atproto.example.org`. Redeploy the same resource. The viewer's HTTP label targets port 8080 over the proxy network. Avoid an origin HTTPS redirect loop. No PDS, OAuth issuer, Relay, AppView or telemetry endpoint needs a DNS record or proxy route.
3. Repeat the audit and exercise the public URL. The smoke test creates, edits and deletes synthetic posts. On failure, it tries to delete each post for which it received a record key. If cleanup fails, use the reported PDS and key with the presenter below. Both accounts' signed history retains those operations.

```sh
HOST=atproto.example.org
sudo env DEMO_PROXY_NETWORK="$NETWORK" DEMO_VIEWER_HOST="$HOST" \
  bash tools/demo/check-coolify.sh "$PROJECT" coolify-proxy
sudo bash tools/demo/smoke.sh "$PROJECT" "https://$HOST"
```

Expect a valid certificate, visible posts from both accounts, matching URIs and CIDs, and successful edits and deletes. Writes and WebSocket upgrades must be rejected. Secret, admin and OAuth paths must be unavailable. On desktop and mobile, verify the timeline hydrates and updates on the same origin without OAuth or a composer. Health checks alone do not prove that the three internal subscriptions work.

Check the proxy and tunnel access logs separately. Filter by the viewer hostname and smoke test time window. The [presenter](../../infra/Presenter.ts) sends its bearer token only to the PDS on loopback. Investigate any logged authorization values or credentials in URLs before sharing the demo. Keep raw logs and environment dumps out of issues.

## 4. Present, restart and recover

Each service publishes its initial credentials or pins with a hard link on the same volume. Use volumes that support hard links. If setup stops before publishing a file, restart the service. Setup ignores its own unfinished temporary files. If a saved pin differs from the signing key, restore the matching backup.

In Coolify's terminal for **pds-a** or **pds-b**, run the presenter as the container's Bun user. Use a returned record key for edits and deletion.

```sh
bun --env-file=/data/service.env presenter.mjs create "Hello from Alice"
bun --env-file=/data/service.env presenter.mjs list
bun --env-file=/data/service.env presenter.mjs edit "$RKEY" "Updated"
bun --env-file=/data/service.env presenter.mjs delete "$RKEY"
```

- **Restart** — Save a create receipt from each PDS. Restart the same resource and check that both URIs and CIDs remain in the timeline. Run the smoke test again to prove that ingestion resumed.
- **Back up** — Stop all five services and keep an encrypted, consistent backup of all six project volumes. The `alice` and `bob` volumes contain SQLite data and private `/data/service.env` files created with mode 0600. Each PDS publishes its signing key DID to its own `alice-pin` or `bob-pin` volume. The Relay reads those two volumes read-only and saves its original pins, heads and event log on `relay`. The AppView stores its index and checkpoint on `index`. Keep the project name stable.
- **Roll back** — Record the last tested Git revision before upgrading. Stop the new version and redeploy that revision in the same resource. If the data format changed, restore the matched backup first. Recheck the original receipts, isolation and smoke test. Never run overlapping SQLite writers or restore one database in isolation.
- **Reset** — For a disposable reset, stop the old resource and create a fresh project with empty volumes and the reserved hostname. Verify it before switching the viewer route. Retire only the old project's volumes after checking their names and backup. Losing a private key prevents reopening its repository.

Keep the two accounts synthetic. The demo has no public federation, moderation service or multi-user write path.
