# Effect × AT Protocol

An exploration of building AT Protocol applications with Effect. Scaffolded with [Stack Effect](https://stack-effect.lloydrichards.dev/) v0.30.0 using Bun, React, and Effect 4.2.0. TypeScript 7 and Effect TS-Go provide type-aware linting with the strict Effect preset.

## Layout

```text
apps/client          React + Vite client with a typed Effect HTTP client
apps/server          Effect HTTP server with health and hello endpoints
packages/domain      Shared HTTP API contracts
packages/atproto     Private ESM library for the future AT Protocol implementation
packages/config-typescript  Shared TypeScript configuration
```

The client and server share `@repo/domain`. `@repo/atproto` is an independent library starter: it exports only a sample greeting for now. No AT Protocol SDK, authentication, PDS, or network operations are implemented yet.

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

All packages are private. This is a development scaffold, not a deployed application or an AT Protocol implementation.
