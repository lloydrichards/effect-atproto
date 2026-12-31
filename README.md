# Effect × AT Protocol

Build AT Protocol clients and servers with Effect and TypeScript.

[![Effect × AT Protocol, a TypeScript SDK for clients and servers](.docs/social-preview.png)](https://effect-atproto.lloydrichards.dev/)

**[Documentation](https://effect-atproto.lloydrichards.dev/)** · [Live demo](https://atproto.lloydrichards.dev/) · [Local documentation site](apps/docs/README.md) · [Run locally](#run-locally)

## Live demo

Alice and Bob publish from independent servers to one shared timeline. Explore the isolated, read-only demo without signing in. Select **Relay** to see how it verifies signed commits, then **Inspect record** to find a post’s address and content identifier.

<p align="center">
  <a href="https://atproto.lloydrichards.dev/">
    <img src=".docs/agents/images/coolify-desktop.png" width="600" alt="Alice’s and Bob’s personal data servers feed one Relay. The AppView indexes both posts in the same timeline.">
  </a>
</p>

## Run locally

To publish your own posts, install Bun 1.5.0 and Node.js 24 or later. Start the stack from the repository root.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the [local app](http://127.0.0.1:13000). Sign in as `alice.test` with `PDS_A_PASSWORD` from `.alchemy/local.env`. Approve access and publish a post. Repeat as `bob.test` with `PDS_B_PASSWORD`. Both posts appear in the same timeline.

## Explore the stack

- [Follow a post from its author to a feed](https://effect-atproto.lloydrichards.dev/docs#how-a-post-reaches-a-feed) or [trace a local write](apps/client/README.md#follow-a-create-post-trace).
- [Run the read-only viewer with Docker Compose](.docs/agents/compose.md) and [present a live edit](apps/client/README.md#present-a-live-edit).
- [Find local ports and data](.docs/agents/alchemy.md), [run the checks](.docs/agents/testing.md#checks) or browse the [project guides](.docs/README.md).

## SDK

Install the latest published SDK with Node.js 24 or later and use ES modules. One package includes the AT Protocol and Bluesky APIs.

```sh
npm install --save-exact effect-atproto effect@4.2.1
```

```ts
import { Repo, XrpcClient } from "effect-atproto";
import { Post, Profile } from "effect-atproto/bsky";
```

[Follow the SDK examples](examples/README.md) from a public read to an authenticated write.

- [`effect-atproto`](packages/effect-atproto/README.md) provides AT Protocol clients and servers. [Explore a public repository](examples/repo-explorer/README.md).
- [`effect-atproto/bsky`](packages/bsky/README.md) reads profiles and publishes text posts. [Run the Bluesky bot](examples/bluesky-bot/README.md).

### What's new in 0.4.0

These APIs require `effect-atproto@0.4.0` or later. To try them before publication, install the workspace dependencies, run `bun run --cwd packages/effect-atproto build` and use the examples in this checkout.

- [Generate a collection](packages/effect-atproto/GUIDE.md#generate-a-collection) from local Lexicons with `effect-atproto/lexicon-generator`. [Statusphere](examples/statusphere/README.md) uses the generated collection to publish an emoji.
- [Manage OAuth sessions](packages/effect-atproto/GUIDE.md#send-authenticated-requests) with `effect-atproto/oauth`. Choose the browser or Node adapter and install its optional peer. To use an existing session, replace `XrpcClient.fromOAuthSession` with `OAuth.fromSession`.
- [Read or update a signed repository](packages/effect-atproto/GUIDE.md#work-with-signed-repository-snapshots) with `SignedRepo.Repository.openBlocks`. The [PDS host](apps/pds/README.md#host-multiple-accounts-in-one-process) stores each account's blocks in SQLite and shares one event sequence across accounts.

[Release checklist](.changeset/README.md)
