# Public API design for 0.3.0

These decisions govern the public declarations, examples and tests for
`effect-atproto` and `effect-atproto/bsky`. They follow the
[API review](public-api-review-0.3.0.md). The precedents below use
[Effect 4.2.1](https://github.com/Effect-TS/effect/tree/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src).

## Values and operation contracts

1. Brand validated `Syntax.Cid`, `Syntax.Tid`, `AtUri.Record` and `Post.Text`. Keep the wire representation a string. Reserve brands for distinctions that change what a caller can safely pass. When a schema validates an existing branded domain type, preserve that brand in its decoded value wherever practical. For example, `Lexicon.JsonLink` accepts a plain string in the wire wrapper and exposes `Syntax.Cid` on the decoded `$link`.
2. Accept structural `LexCbor.CidLinkInput` from other libraries. Return checked `LexCbor.CidLink` with version 1, raw or DAG-CBOR codec and SHA-256 multihash.
3. Brand the checked future discriminator in `Lexicon.openUnion`. Check the specific union's known tags in both directions. Preserve extension fields. Use a member schema to narrow a value.
4. Use named options for repository and snapshot operations. Require an explicit `previous` option for verification and recovery. Keep missing single deletes successful with `None` and missing batch deletes typed failures.
5. Require `bytes: Option.Option<Uint8Array>` on open. Omit `expectedCid` to skip the check, pass `None` to require an empty repository or `Some(cid)` to pin a head.
6. Require a nonempty batch and enforce 1–200 writes at runtime. `StagedBatch.results` is nonempty and in request order. Unchanged updates can leave `diff.ops` empty.
7. Name the raw XRPC descriptor `Identity.resolveHandleQuery`. Keep `resolver.resolveHandle` for the verified operation. Add suffixes only for real ambiguity.

[MachineId](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/cluster/MachineId.ts#L19-L33) pairs a branded schema with its inferred type. [EventJournal.write](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/eventlog/EventJournal.ts#L52-L94) groups related inputs into one argument. [EventLog.writeMany](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/eventlog/EventLog.ts#L119-L145) takes a nonempty batch and preserves input order. A caller can therefore correlate each result with its request even when fewer changes reach storage.

## Services and domain modules

8. Expose signing as a `SignedRepo.Signer` context service. A caller can substitute the signing provider without changing repository code.
9. Give the service an Effect operation, `sign(bytes): Effect.Effect<Uint8Array, SigningError>`. Capture provider dependencies when building the layer.
10. Keep primitive schema and type pairs in `Syntax`. Create a module for independent behavior such as TID generation and ordering. Keep post text with its post.
11. Give complete record addresses their own `AtUri` module with `Record`, `RecordParts`, `RecordPartsFromString` and `record`. Keep general AT URI syntax in `Syntax.AtUri`.
12. Keep textual CIDs in `Syntax` and native links in `LexCbor`. No separate CID module is needed.
13. Type low-level descriptor inputs with validated values. Accept raw strings in conveniences such as post drafts and the generator's previous revision. Validate before dispatch and preserve domain errors.

The module boundary follows the operations a caller needs. A new spelling rule belongs with its schema. A value that supports parsing, formatting and composition across packages can justify a separate module. For example, [Post](../packages/bsky/src/Post.ts) owns the plain-text limits, while [AtUri](../packages/core/src/AtUri.ts) parses addresses for any collection.

## Signer lifetime and failures

14. Only the four staging operations require `Signer`. Opening, reading, verifying and recovering work without it. The PDS captures its signer when building the account repository.
15. Bind a signer to `accountDid` separately from `keyDid`. Require the algorithm identifier `jwtAlg` for the repository peer's signing contract. Check the account before signing and use one signer per batch. The application owns key rotation and persistent binding checks.
16. Report `SigningError` with tag `RepoSigningError` and reasons `AccountMismatch`, `Unavailable` and `Rejected`. Keep acquisition failures on the provider layer and preserve interruption and defects.
17. Supply `Signer.layerFromKeypair({ accountDid, keypair })` for native keys. Keep the Promise boundary in adapters. Interrupting a write cannot cancel a native signing request already in flight. Use `Signer.layer(provider)` to validate an Effect provider's account and key DIDs and `Signer.of` for direct test substitutions.
18. Use plain values for total functions, `Option` for absence and `Result<A, SchemaError>` for pure checked construction. Use `Effect` for operations, `Stream` for streams and `Layer` for construction.
19. Validate exactly one collection and key in `Syntax.RecordPath`. Construct record URIs from either `{ repo, path }` or `{ repo, collection, rkey }`. Validate components before joining and preserve spelling.

```ts
import { Effect, Option } from "effect";
import { SignedRepo } from "effect-atproto";

const create = (did: string) =>
  Effect.gen(function* () {
    const repository = yield* SignedRepo.Repository;
    const view = yield* repository.open({ did, bytes: Option.none() });
    return yield* view.stageCreate({
      collection: "app.bsky.actor.profile",
      rkey: "self",
      record: { $type: "app.bsky.actor.profile", displayName: "Alice" },
    });
  });
```

The program requires both `Repository` and `Signer`. Returning the view before staging requires only `Repository`. The [PDS](../apps/pds/src/pds/Repository.ts) captures the signer once so callers can use the account repository without supplying the key again.

| Operation on an acquired snapshot | Success                | Typed failures                                                                              | Required service |
| --------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------- | ---------------- |
| `getRecord`                       | `Option<StoredRecord>` | `RepositoryError`                                                                           | None             |
| `stageCreate`                     | `StagedCreate`         | `RepositoryError`, `SigningError`, `RecordAlreadyExists`                                    | `Signer`         |
| `stageUpdate`                     | `StagedUpdate`         | `RepositoryError`, `SigningError`, `RecordNotFound`                                         | `Signer`         |
| `stageDelete`                     | `Option<StagedWrite>`  | `RepositoryError`, `SigningError`                                                           | `Signer`         |
| `stageWrites`                     | `StagedBatch`          | `RepositoryError`, `SigningError`, `RecordAlreadyExists`, `RecordNotFound`, `DuplicatePath` | `Signer`         |

[CryptoError](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/crypto/CryptoError.ts#L202) groups related failure reasons under one error tag. [Host.hostFromString](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/net/Host.ts#L262) returns a `Result` for pure checked construction. These patterns guide `SigningError` and `AtUri.record` respectively.

## Helpers and conventions

20. Use built-in schema constructors and decoders. Choose `make` for trusted literals, `makeOption` for optional validation and `Schema.decodeResult` or `Schema.decodeUnknownEffect` for structured errors.
21. Compare native links by bytes with `LexCbor.CidLinkEquivalence`. Key maps by canonical CID strings because different implementations can have different object equality and hashing.
22. Expose `Tid.Order` using `Order.String`. Fixed-width sortable text orders timestamps and then clock IDs.
23. A syntax brand proves syntax alone. `Tid.PartsFromString` additionally checks the numeric range. Use it before relying on numeric parts.
24. Reserve dual forms for transformations of a domain value where both call styles help. Keep service calls and post creation direct.

[String.Order](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/String.ts#L83) reuses the built-in string ordering. The [TID tests](../packages/core/test/Tid.test.ts) check its use with revisions. The [signed repository tests](../packages/core/test/SignedRepo.test.ts) cover the service requirements, interruption, failures and equivalence across native links. The [packed consumer](../packages/effect-atproto/scripts/check-package.sh) checks the declarations that downstream TypeScript projects actually import.
