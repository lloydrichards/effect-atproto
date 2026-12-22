---
type: Experiment
title: A signed repository export verified in Rust
description: Write a Bluesky post with the TypeScript repository library and verify its signed CAR export with an independent Rust implementation.
tags: [atproto, effect, repository, car, mst, verification]
sources:
  - id: spec
    resource: https://atproto.com/specs/repository
    title: AT Protocol repository specification
  - id: ts
    resource: https://registry.npmjs.org/@atproto/repo/0.12.2
    title: "@atproto/repo 0.12.2"
  - id: rust
    resource: https://docs.rs/crate/atproto-repo/0.15.0
    title: Rust atproto-repo 0.15.0
  - id: run
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/README.md
    title: Signed repository export experiment instructions
  - id: writer
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/write.ts
    title: TypeScript repository writer and CAR fixtures
  - id: verifier
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/verify/src/main.rs
    title: Independent Rust verifier
---

# A signed repository export verified in Rust

The TypeScript writer stored one `app.bsky.feed.post` record, signed the repository commit, and exported it as a CAR. The independent Rust verifier accepted the signature and recovered the exact post at its expected AT URI. The probe ran locally with a test DID and an ephemeral secp256k1 key.[^writer][^verifier]

## Original setup

The archived writer and verifier ran on Bun 1.4.2 and Rust 1.100.0. The writer uses Effect 4.2.0 to run the steps, `@atproto/repo` 0.12.2 for the repository, `@atproto/crypto` 0.5.9 for signing, and `@atproto/car` 0.1.1 through the repo package. The verifier uses the Rust `atproto-repo` and `atproto-identity` crates at 0.15.0.[^run][^ts][^rust]

## What the archive contains

The `dist/post.car` fixture is a 562-byte CAR v1 with three blocks. The writer creates an empty repository, applies the post as a write, and exports the resulting snapshot. The archive header names the signed v3 commit as the root. The commit points to the Merkle search tree. The tree maps `app.bsky.feed.post/3jui7kd2z2y2e` to the post's CID. Following the signed commit's tree link to the record proves which record bytes the repository committed at that path.[^spec][^writer][^verifier]

```text
CAR root → signed commit → Merkle search tree → post record
```

Two fresh runs produced the same record and tree CIDs. Each created a new key and repository revision, so the signed commit and its CID changed.[^writer][^verifier]

The verifier receives the expected repository DID and the fixture's public key separately from the CAR. In the live stack, the verifier would obtain the repository key from the account's DID document. See [AT Protocol identity](../protocol/identity.md).[^verifier]

## What the independent verifier checked

| Input                                                | Observed result                                                                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Full CAR and matching key and DID                    | Verified the commit signature, block CIDs, tree structure and completeness. The tree returned the expected post text and creation time. |
| Full CAR and a different valid public key            | The commit signature check rejected it.                                                                                                 |
| Full CAR and a different expected DID                | The repository identity check rejected it.                                                                                              |
| CAR with altered record bytes under the original CID | The block CID check rejected it.                                                                                                        |
| CAR with the record block omitted                    | The signed commit still verified. The full-tree completeness check and the record read both rejected the missing block.                 |

The last case matters for the Relay. A commit can authenticate the repository state it names while an archive carries only part of that state. A full export needs a completeness check. A sync event can carry a partial CAR and requires different checks, such as verifying the change against the previous repository state. See [repositories](../protocol/repositories.md) and [synchronization](../protocol/synchronization.md).[^spec][^rust][^verifier]

For the [two-PDS demo](../two-pds-proof-of-concept.md), this gives us a writer candidate and an independent verifier. Effect can coordinate the write and export while the repository library handles canonical encoding, content IDs, the tree, and signing. The [restart spike](signed-repo-restart.md) extends the fixture to check whether the saved repository and its sync event survive process death together.[^writer]

[^spec]: [AT Protocol repository specification](https://atproto.com/specs/repository).

[^ts]: [@atproto/repo 0.12.2](https://registry.npmjs.org/@atproto/repo/0.12.2).

[^rust]: [Rust atproto-repo 0.15.0](https://docs.rs/crate/atproto-repo/0.15.0).

[^run]: Standalone commands in the archived `signed-repo/README.md`.

[^writer]: TypeScript writer and CAR variants in the archived `signed-repo/write.ts`.

[^verifier]: Rust acceptance and failure checks in the archived `signed-repo/verify/src/main.rs`.
