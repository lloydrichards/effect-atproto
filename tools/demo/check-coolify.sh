#!/usr/bin/env bash
# With no arguments, check the source with Bun and render without a daemon.
# With PROJECT PROXY_CONTAINER, also audit the actual deployment.
set -euo pipefail
cd "$(dirname "$0")/../.."
project=${1:-atproto-check}
proxy=${2:-}
network=${DEMO_PROXY_NETWORK:-coolify}
host=${DEMO_VIEWER_HOST:-atproto.invalid}
if [[ $# != 0 && $# != 2 ]] || [[ ! $host =~ ^[a-z0-9.-]+$ ]]; then
  echo 'Expected [PROJECT PROXY_CONTAINER] and a bare lowercase DEMO_VIEWER_HOST.' >&2
  exit 1
fi

# Compose normalizes both label forms to a mapping. Check the source in CI
# because Coolify's Raw parser appends list entries before Compose sees it.
if [[ $# == 0 ]]; then
  bun --no-env-file -e '
    const { services } = Bun.YAML.parse(await Bun.file("compose.coolify.yaml").text())
    for (const [name, service] of Object.entries(services)) {
      if (service.labels !== undefined && !Array.isArray(service.labels)) {
        throw new Error(`Use a list of KEY=value labels for ${name} in Coolify Raw Compose`)
      }
    }
  '
fi

compose=(docker compose -p "$project" -f compose.coolify.yaml)
config=$("${compose[@]}" config --format json)
jq -e --arg network "$network" --arg host "$host" '
  .networks.proxy.external and .networks.proxy.name == $network and
  .networks.reads.internal and .networks.sources.internal and .networks.stream.internal and
  (.services | keys) == ["appview","pds-a","pds-b","relay","viewer"] and
  (.services | map_values(.networks | keys)) == {
    "pds-a":["sources"], "pds-b":["sources"], relay:["sources","stream"],
    appview:["reads","stream"], viewer:["proxy","reads"]
  } and
  (.services | map_values([.volumes[]? | [.source,.target,(.read_only // false)]] | sort)) == {
    "pds-a":[["alice","/data",false],["alice-pin","/pin",false]],
    "pds-b":[["bob","/data",false],["bob-pin","/pin",false]],
    relay:[["alice-pin","/pins/a",true],["bob-pin","/pins/b",true],["relay","/data",false]],
    appview:[["index","/data",false]], viewer:[]
  } and
  .services.viewer.labels == {
    caddy:("http://" + $host), "caddy.reverse_proxy":"{{upstreams 8080}}",
    caddy_ingress_network:$network
  } and
  all(.services | del(.viewer)[]; (.labels | length) == 0) and
  all(.services[];
    .read_only and .healthcheck and (.ports | length) == 0 and
    (.build.args | length) == 0 and (.build.secrets | length) == 0 and
    (.env_file | length) == 0 and (.secrets | length) == 0 and
    all(.environment | keys[]; test("KEY|TOKEN|SECRET|PASSWORD|TRACE|OTEL|OAUTH") | not)
  )
' <<<"$config" >/dev/null || { echo "Unsafe Compose configuration." >&2; exit 1; }
echo "Raw Compose configuration passed."
if [[ $# == 0 ]]; then exit 0; fi

# Compare actual networks, volume ownership and ingress to the checked file.
ids=$("${compose[@]}" ps -q)
mapfile -t containers <<<"$ids"
[[ ${#containers[@]} == 5 ]] || { echo "Expected five running containers." >&2; exit 1; }
docker inspect "${containers[@]}" | jq -e --argjson expected "$config" '
  def service: .Config.Labels["com.docker.compose.service"];
  (map(service) | sort) == ($expected.services | keys) and
  all(.[];
    $expected.services[service] as $want |
    .State.Health.Status == "healthy" and .HostConfig.ReadonlyRootfs and
    (.HostConfig.PortBindings | length) == 0 and
    (.NetworkSettings.Networks | keys) ==
      ([$want.networks | keys[] | $expected.networks[.].name] | sort) and
    ([.Mounts[] | [.Name,.Destination,.RW]] | sort) ==
      ([$want.volumes[]? | [$expected.volumes[.source].name,.target,(.read_only | not)]] | sort) and
    (.Config.Labels | with_entries(select(.key | test("^(caddy|traefik)")))) == ($want.labels // {}) and
    all(.Config.Env[]; test("^(DEMO_|PDS_SIGNING_KEY=|PDS_WRITE_TOKEN=|POST_TRACE_|OTEL_|PDS_OAUTH_)") | not)
  )
' >/dev/null || { echo "Container isolation or health check failed." >&2; exit 1; }

# The proxy may serve other applications. The three private networks may
# contain only the services declared here, irrespective of their DNS names.
for tier in sources stream reads; do
  name=$(jq -r --arg tier "$tier" '.networks[$tier].name' <<<"$config")
  members=$(jq --arg tier "$tier" '[.services[] | select(.networks | has($tier))] | length' <<<"$config")
  docker network inspect "$name" | jq -e --argjson count "$members" '
    .[0].Internal and (.[0].Containers | length) == $count
  ' >/dev/null || { echo "Unexpected access to $tier." >&2; exit 1; }
done

docker inspect "$proxy" | jq -e --arg net "$network" --argjson expected "$config" '
  .[0].NetworkSettings.Networks as $joined |
  ($joined | has($net)) and
  all($expected.networks[] | select(.internal); .name as $n | $joined | has($n) | not)
' >/dev/null || { echo "Unexpected proxy network membership." >&2; exit 1; }

# Compare logs and assets inside each PDS. Never print or copy its secrets out.
for pds in pds-a pds-b; do
  "${compose[@]}" exec -T "$pds" sh -ec 'test "$(stat -c %a /data/service.env)" = 600'
  {
    "${compose[@]}" exec -T viewer sh -ec 'cat public/index.html public/assets/*'
    for id in "${containers[@]}"; do
      docker logs --tail 1000 "$id" 2>&1 || exit 1
    done
  } | "${compose[@]}" exec -T "$pds" bun -e '
    const data = await Bun.stdin.text();
    const values = (await Bun.file("/data/service.env").text()).trim().split("\n").map(line => line.split("=")[1]);
    if (!data.length || values.length !== 2 || values.some(s => !/^[a-f0-9]{64}$/.test(s) || data.includes(s))) process.exit(1);
  ' || { echo "Credential check failed for $pds." >&2; exit 1; }
done
echo "Container isolation, viewer assets and recent service logs passed."
