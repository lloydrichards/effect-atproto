# Effect × AT Protocol

The goal is a full Effect-first AT Protocol stack. An `effect/ui` frontend publishes to an Effect Personal Data Server (PDS) and reads a feed from an Effect AppView. An Effect Relay combines repository updates from multiple PDSes so the AppView can build that feed. Shared AT Protocol code supports all four pieces.

The first proof of concept uses two test accounts on separate instances of the same PDS. Publish one post from each account and see both in one timeline. The [two-PDS proof of concept](.docs/research/atproto/two-pds-proof-of-concept.md) maps the request and update paths. The [research questions](.docs/research/atproto/research-questions.md#research-for-the-two-pds-demo) list the experiments that will inform implementation.

Start with the [interactive AT Protocol lessons](.docs/research/atproto/stack-walkthrough.md) to read an AppView profile, find a post on its PDS, and trace a publish through the planned stack. [AT Protocol for frontend engineers](.docs/research/atproto/getting-started.md) explains the concepts behind the walkthroughs.

## Current workspace

The repo has a [Stack Effect](https://stack-effect.lloydrichards.dev/) starter using Bun, React, and Effect 4.2.0. TypeScript 7 and Effect TS-Go provide type-aware linting with the strict Effect preset.

```text
apps/client          React + Vite client with a typed Effect HTTP client
apps/server          Effect HTTP server with health and hello endpoints
packages/domain      Shared HTTP API contracts
packages/atproto     Private library starter for shared protocol code
packages/config-typescript  Shared TypeScript configuration
experiments          Standalone walkthroughs and protocol probes
```

The client and server share `@repo/domain`. `@repo/atproto` currently exports a sample greeting. The [research graph](.docs/research/atproto/index.md) records what the standalone experiments have tested.

## Get started

Install Bun 1.4.2 and Node.js 24 or newer. Node and npm are used by the library's build and example scripts.

```sh
bun install --frozen-lockfile
cp apps/client/.env.example apps/client/.env
cp apps/server/.env.example apps/server/.env
bun run dev
```

Open <http://localhost:3000>. The API listens at <http://localhost:9000>; `GET /` and `GET /hello` exercise the starter endpoints. The root development command also watches the library build.

For remote development, these are server-local addresses. Use private forwarding or a Tailscale preview rather than exposing the development servers publicly. Configure `ALLOWED_ORIGINS` on the server and `VITE_SERVER_URL` (or `VITE_HTTP_API_URL`) on the client when changing addresses. Never put credentials in client-side `VITE_*` variables.

## Checks

```sh
bun run check         # strict, type-aware Effect lint and TypeScript checks
bun run format:check
bun run test          # library starter test
bun run build         # client, server, and compiled library
```

Run `bun run example` inside `packages/atproto` to exercise its compiled public export.

See [project guides](.docs/README.md), the [lint evaluation](.docs/agents/linting.md), and each workspace README for configuration and extension points. `stack.effect.json` retains the generator configuration for future `stack-effect add` commands.

All packages are private.
