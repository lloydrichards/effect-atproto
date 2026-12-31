// https://atproto.com/specs/repository and https://atproto.com/specs/sync
import { Secp256k1Keypair } from "@atproto/crypto";
import {
  Array as Arr,
  Data,
  Cause,
  Context,
  Exit,
  Fiber,
  Latch,
  Effect,
  Equal,
  Layer,
  Option,
  Schema,
} from "effect";
import { assert, expect, expectTypeOf, it, vi } from "vitest";
import { Car, LexCbor, Lexicon, SignedRepo, Syntax } from "../src/index.js";
import { block, check, identify, parseLink } from "./support/properties.js";

class KeyCreationError extends Data.TaggedError("KeyCreationError")<{
  readonly cause: unknown;
}> {}

const signingKey = Effect.tryPromise({
  try: () => Secp256k1Keypair.create(),
  catch: (cause) => new KeyCreationError({ cause }),
});

const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";

const signerLayer = Layer.unwrap(
  signingKey.pipe(
    Effect.map((keypair) =>
      SignedRepo.Signer.layerFromKeypair({ accountDid: did, keypair }),
    ),
  ),
);

const layers = Layer.merge(SignedRepo.Repository.layer, signerLayer);

const collection = "app.bsky.feed.post";
const firstKey = "3jui7kd2z2y2e";
const secondKey = "3jui7kd2z2y2f";

const record = {
  $type: collection,
  text: "Signed text",
  createdAt: "2026-12-18T00:00:00Z",
};

const decodeRecord = Schema.decodeEffect(
  LexCbor.from(
    Schema.Struct({
      $type: Schema.Literal(collection),
      text: Schema.String,
      createdAt: Schema.String,
    }),
  ),
);

it("stages readonly arrays and preserves native extensions through a collection edit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SignedRepo.Repository;

      const empty = yield* repository.open({ did, bytes: Option.none() });

      const post = Lexicon.collection(collection, {
        key: "tid",
        fields: { text: Schema.String, langs: Schema.Array(Schema.String) },
      });

      const input = {
        ...record,
        langs: ["en"],
        extra: { cells: [Uint8Array.of(1), 2n ** 56n] },
      } as const satisfies SignedRepo.RecordInput;

      const first = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record: input,
      });

      const current = yield* repository.open({
        did,
        bytes: Option.some(first.snapshot),
      });

      const stored = yield* current.getRecord({ collection, rkey: firstKey });
      assert(Option.isSome(stored));

      const decoded = yield* Schema.decodeEffect(LexCbor.from(post.record))(
        stored.value.bytes,
      );

      const replacement = yield* Schema.decodeEffect(SignedRepo.RecordInput)({
        ...decoded,
        text: "Edited",
      });

      const update = yield* current.stageUpdate({
        collection,
        rkey: firstKey,
        record: replacement,
      });

      const reopened = yield* repository.open({
        did,
        bytes: Option.some(update.snapshot),
      });

      const edited = yield* reopened.getRecord({ collection, rkey: firstKey });
      assert(Option.isSome(edited));

      const result = yield* Schema.decodeEffect(
        LexCbor.from(SignedRepo.RecordInput),
      )(edited.value.bytes);

      expect(result).toEqual({ ...input, text: "Edited" });
    }).pipe(Effect.provide(layers)),
  ));

it("requires a map at the root even when a value is valid inside a record", () => {
  for (const value of [null, "text", [1], Uint8Array.of(2)]) {
    expect(Schema.decodeUnknownResult(SignedRepo.RecordInput)(value)._tag).toBe(
      "Failure",
    );
  }
});

it.each([
  { $bytes: "AA==" },
  { $link: "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4" },
  1n << 63n,
  1.5,
])("rejects non-native extensions before staging: %s", (value) => {
  const input = { ...record, future: [{ value }] };

  expect(Schema.decodeUnknownResult(SignedRepo.RecordInput)(input)._tag).toBe(
    "Failure",
  );
});

it("preserves record bytes and CIDs across CAR and block reads", () =>
  check(
    block,
    (input) =>
      Effect.gen(function* () {
        const repositories = yield* SignedRepo.Repository;

        const empty = yield* repositories.open({ did, bytes: Option.none() });
        const ref = yield* identify(input);

        const staged = yield* empty.stageCreate({
          collection,
          rkey: firstKey,
          record: {
            ...record,
            embed: { ref, optional: undefined },
            data: { "/": input.bytes, bytes: input.bytes },
          },
        });

        const reopened = yield* repositories.open({
          did,
          bytes: Option.some(staged.snapshot),
        });

        const archive = yield* Car.read(staged.snapshot);

        const blocks = yield* repositories.openBlocks({
          did,
          root: Option.some(staged.diff.commit),
          get: (cid) => Effect.succeed(archive.get(cid)),
        });

        const key = { collection, rkey: firstKey };
        const stored = yield* reopened.getRecord(key);
        const fromBlocks = yield* blocks.getRecord(key);

        if (
          Option.isNone(stored) ||
          Option.isNone(fromBlocks) ||
          !Equal.equals(stored.value.bytes, fromBlocks.value.bytes)
        )
          return false;

        if (Option.isNone(reopened.head)) return false;
        const link = LexCbor.from(LexCbor.CidLink);
        const commit = staged.diff.commit;

        const decoded = yield* Schema.decodeEffect(link)(
          yield* Schema.encodeEffect(link)(commit),
        );

        const post = LexCbor.from(
          Schema.Struct({
            embed: Schema.Struct({ ref: LexCbor.CidLink }),
            data: Schema.Struct({
              "/": Schema.Uint8Array,
              bytes: Schema.Uint8Array,
            }),
          }),
        );

        const { embed, data } = yield* Schema.decodeEffect(post)(
          stored.value.bytes,
        );

        const same = Schema.toEquivalence(LexCbor.CidLink);

        return (
          same(commit, reopened.head.value.cid) &&
          same(commit, decoded) &&
          same(staged.recordCid, stored.value.cid) &&
          same(staged.recordCid, fromBlocks.value.cid) &&
          same(ref, embed.ref) &&
          Equal.equals(data.bytes, input.bytes) &&
          Equal.equals(data["/"], input.bytes) &&
          !same(commit, staged.recordCid)
        );
      }).pipe(Effect.scoped),
    20,
  ).pipe(Effect.provide(layers), Effect.runPromise));

it("restores nested CID links in structured clones on create and update", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;

      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const ref = parseLink(
        "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
      );

      const post = { ...record, embeds: [{ ref }] };
      const copy = structuredClone(post);

      expect(Schema.is(SignedRepo.RecordInput)(copy)).toBe(false);

      const created = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record: copy,
      });

      const opened = yield* repositories.open({
        did,
        bytes: Option.some(created.snapshot),
      });

      const edited = { ...post, text: "Edited" };

      const updated = yield* opened.stageUpdate({
        collection,
        rkey: firstKey,
        record: structuredClone(edited),
      });

      const encode = Schema.encodeEffect(LexCbor.from(SignedRepo.RecordInput));

      const initial = yield* identify({
        codec: 0x71,
        bytes: yield* encode(post),
      });

      const changed = yield* identify({
        codec: 0x71,
        bytes: yield* encode(edited),
      });

      expect(created.recordCid.equals(initial)).toBe(true);
      expect(updated.recordCid.equals(changed)).toBe(true);
    }).pipe(Effect.provide(layers)),
  ));

it("rejects unsupported nested links before signing creates and updates", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;

      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const first = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record,
      });

      const opened = yield* repositories.open({
        did,
        bytes: Option.some(first.snapshot),
      });

      // The first generic DAG-PB CID in the interop baseline.
      const bytes = yield* Schema.decodeEffect(Schema.Uint8ArrayFromHex)(
        "01701220c3c4733ec8affd06cf9e9ff50ffc6bcd2ec85a6170004bb709669c31de94391a",
      );

      const ref = {
        version: 1 as const,
        code: 0x70,
        bytes,
        "/": bytes,
        multihash: { code: 0x12, digest: bytes.subarray(4) },
        equals: (other: LexCbor.CidLink) => other.bytes === bytes,
        toString: () =>
          "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
      };

      const invalid = { ...record, embeds: [{ ref }] };

      const create = yield* Effect.flip(
        empty.stageCreate({ collection, rkey: firstKey, record: invalid }),
      );

      const update = yield* Effect.flip(
        opened.stageUpdate({ collection, rkey: firstKey, record: invalid }),
      );

      for (const error of [create, update]) {
        expect(error).toBeInstanceOf(SignedRepo.RepositoryError);
        expect(error).toMatchObject({ operation: "stage" });
      }
    }).pipe(Effect.provide(layers)),
  ));

it("stages and verifies successive snapshots without changing earlier views", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* SignedRepo.Signer;
      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const oversized = yield* Effect.flip(
        empty.stageWrites({
          writes: [
            { action: "create", collection, rkey: firstKey, record },
            {
              action: "create",
              collection,
              rkey: secondKey,
              record: { ...record, data: new Uint8Array(1_000_000) },
            },
          ],
        }),
      );

      expect(oversized).toMatchObject({
        operation: "stage",
        message: "The record block exceeds the commit event size limit.",
      });

      const first = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record,
      });

      expect(empty.head).toEqual(Option.none());
      expect(yield* empty.getRecord({ collection, rkey: firstKey })).toEqual(
        Option.none(),
      );

      const initial = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.none(),
        event: first.diff,
      });

      const head = yield* repositories.open({
        did,
        bytes: Option.some(first.snapshot),
        expectedCid: Option.some(Syntax.Cid.make(first.diff.commit.toString())),
      });

      const second = yield* head.stageCreate({
        collection,
        rkey: secondKey,
        record,
      });

      const received = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.some(initial),
        event: second.diff,
      });

      expect(yield* head.getRecord({ collection, rkey: secondKey })).toEqual(
        Option.none(),
      );
      expect(second.diff.since).toBe(first.diff.rev);
      expect(second.diff.prevData).toEqual(
        Option.getOrUndefined(head.head)?.data,
      );

      const next = yield* repositories.open({
        did,
        bytes: Option.some(received),
        expectedCid: Option.some(
          Syntax.Cid.make(second.diff.commit.toString()),
        ),
      });

      const found = yield* next.getRecord({
        collection,
        rkey: secondKey,
        cid: second.recordCid.toString(),
      });

      if (Option.isNone(found))
        assert.fail("The verified snapshot is missing the staged record.");

      expect(found.value.cid.equals(second.recordCid)).toBe(true);
      expect(yield* decodeRecord(found.value.bytes)).toEqual(record);
    }).pipe(Effect.provide(layers)),
  ));

const stageFirst = Effect.gen(function* () {
  const repositories = yield* SignedRepo.Repository;
  const key = yield* SignedRepo.Signer;
  const empty = yield* repositories.open({ did, bytes: Option.none() });

  const { snapshot, diff } = yield* empty.stageCreate({
    collection,
    rkey: firstKey,
    record,
  });

  return { repositories, key, snapshot, diff };
});

it("distinguishes an unchecked head from an explicitly empty or pinned head", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, diff } = yield* stageFirst;
      const bytes = Option.some(snapshot);
      const pin = Option.some(Syntax.Cid.make(diff.commit.toString()));

      const empty = yield* repositories.open({
        did,
        bytes: Option.none(),
        expectedCid: Option.none(),
      });

      const loaded = yield* repositories.open({ did, bytes });

      expect(empty.head).toEqual(Option.none());
      expect(Option.map(loaded.head, (head) => head.cid)).toEqual(
        Option.some(diff.commit),
      );
      expect(diff.since).toBeNull();
      expect(
        yield* loaded.getRecord({
          collection,
          rkey: firstKey,
          cid: "different",
        }),
      ).toEqual(Option.none());
      expect(
        yield* Effect.flip(
          repositories.open({ did, bytes, expectedCid: Option.none() }),
        ),
      ).toMatchObject({ operation: "open" });
      expect(
        yield* Effect.flip(
          repositories.open({ did, bytes: Option.none(), expectedCid: pin }),
        ),
      ).toMatchObject({ operation: "open" });
      expect(
        yield* Effect.flip(
          repositories.open({
            did,
            bytes,
            expectedCid: Option.some(
              Syntax.Cid.make(
                "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
              ),
            ),
          }),
        ),
      ).toMatchObject({ operation: "open" });
    }).pipe(Effect.provide(layers)),
  ));

it("rejects a duplicate key in a reopened snapshot", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot } = yield* stageFirst;

      const opened = yield* repositories.open({
        did,
        bytes: Option.some(snapshot),
      });

      const duplicate = yield* Effect.flip(
        opened.stageCreate({ collection, rkey: firstKey, record }),
      );

      expect(duplicate).toBeInstanceOf(SignedRepo.RecordAlreadyExists);
    }).pipe(Effect.provide(layers)),
  ));

it("distinguishes a repeated batch path from a conflict with a stored record", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot } = yield* stageFirst;

      const opened = yield* repositories.open({
        did,
        bytes: Option.some(snapshot),
      });

      const create = {
        action: "create",
        collection,
        rkey: secondKey,
        record,
      } as const;

      expect(
        yield* Effect.flip(opened.stageWrites({ writes: [create, create] })),
      ).toMatchObject({
        _tag: "SignedDuplicatePath",
        path: `${collection}/${secondKey}`,
      });
      expect(
        yield* Effect.flip(
          opened.stageWrites({ writes: [{ ...create, rkey: firstKey }] }),
        ),
      ).toMatchObject({
        _tag: "SignedRecordAlreadyExists",
        path: `${collection}/${firstKey}`,
      });
    }).pipe(Effect.provide(layers)),
  ));

it("distinguishes verification failures from opening the previous snapshot", () => {
  const layer = SignedRepo.Repository.layer;
  expectTypeOf<
    Layer.Success<typeof layer>
  >().toEqualTypeOf<SignedRepo.Repository>();
  expectTypeOf<
    Layer.Error<typeof layer>
  >().toEqualTypeOf<SignedRepo.BackendUnavailable>();
  expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<never>();

  return Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, key, diff, snapshot } = yield* stageFirst;
      const other = yield* signingKey;
      const otherDid = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
      const invalid = Uint8Array.of(0);

      const signature = yield* Effect.flip(
        repositories.verify({
          did,
          signingKey: other.did(),
          previous: Option.none(),
          event: diff,
        }),
      );

      expect(signature).toMatchObject({
        _tag: "SignedVerificationError",
        reason: { _tag: "SignatureMismatch" },
      });
      expect(
        yield* Effect.flip(
          repositories.recover({
            did,
            signingKey: other.did(),
            previous: Option.none(),
            snapshot,
          }),
        ),
      ).toMatchObject({
        reason: { _tag: "SignatureMismatch" },
      });

      // Both envelopes now claim the expected DID but the signed root belongs to another account.
      expect(
        yield* Effect.flip(
          repositories.verify({
            did: otherDid,
            signingKey: other.did(),
            previous: Option.none(),
            event: {
              ...diff,
              repo: otherDid,
            },
          }),
        ),
      ).toMatchObject({
        reason: { _tag: "InvalidData" },
      });
      expect(
        yield* Effect.flip(
          repositories.recover({
            did: otherDid,
            signingKey: other.did(),
            previous: Option.none(),
            snapshot,
          }),
        ),
      ).toMatchObject({
        reason: { _tag: "InvalidData" },
      });
      expect(
        yield* Effect.flip(
          repositories.verify({
            did,
            signingKey: key.keyDid,
            previous: Option.none(),
            event: {
              ...diff,
              blocks: invalid,
            },
          }),
        ),
      ).toMatchObject({
        reason: { _tag: "InvalidData" },
      });
      expect(
        yield* Effect.flip(
          repositories.recover({
            did,
            signingKey: key.keyDid,
            previous: Option.none(),
            snapshot: invalid,
          }),
        ),
      ).toMatchObject({
        reason: { _tag: "InvalidData" },
      });
      expect(
        yield* Effect.flip(
          repositories.verify({
            did,
            signingKey: key.keyDid,
            previous: Option.some(snapshot),
            event: diff,
          }),
        ),
      ).toMatchObject({
        reason: { _tag: "Continuity" },
      });
      expect(
        yield* Effect.flip(
          repositories.verify({
            did,
            signingKey: key.keyDid,
            previous: Option.some(invalid),
            event: diff,
          }),
        ),
      ).toMatchObject({
        _tag: "SignedRepositoryError",
        operation: "open",
      });
    }).pipe(Effect.provide([layer, signerLayer])),
  );
});

it("rejects advertised writes that differ from the verified operations", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, key, diff } = yield* stageFirst;
      const [op] = diff.ops;

      if (!op) assert.fail("Missing advertised create.");

      const misleading = {
        version: diff.commit.version,
        code: diff.commit.code,
        bytes: diff.commit.bytes,
        multihash: diff.commit.multihash,
        equals: () => false,
        toString: () => op.cid.toString(),
      };

      yield* Effect.forEach(
        [[], [{ ...op, cid: misleading }]],
        (ops) =>
          Effect.gen(function* () {
            const advertised = yield* Effect.flip(
              repositories.verify({
                did,
                signingKey: key.keyDid,
                previous: Option.none(),
                event: {
                  ...diff,
                  ops,
                },
              }),
            );

            expect(advertised).toMatchObject({
              reason: { _tag: "InvalidData" },
              message:
                "The event operations do not match the verified repo diff.",
            });
          }),
        { discard: true },
      );
    }).pipe(Effect.provide(layers)),
  ));

it("uses the first CAR root as the repository commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* SignedRepo.Signer;
      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const staged = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record,
      });

      const archive = yield* Car.read(staged.diff.blocks);

      const blocks = yield* Car.write(
        [staged.diff.commit, staged.recordCid],
        archive.blocks,
      );

      const verified = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.none(),
        event: {
          ...staged.diff,
          blocks,
        },
      });

      expect(
        Option.getOrUndefined(
          (yield* repositories.open({ did, bytes: Option.some(verified) }))
            .head,
        )?.cid,
      ).toEqual(staged.diff.commit);
      expect(
        Option.getOrUndefined(
          (yield* repositories.open({ did, bytes: Option.some(blocks) })).head,
        )?.cid,
      ).toEqual(staged.diff.commit);

      const reversed = yield* Car.write(
        [staged.recordCid, staged.diff.commit],
        archive.blocks,
      );

      const rejected = yield* Effect.flip(
        repositories.verify({
          did,
          signingKey: key.keyDid,
          previous: Option.none(),
          event: {
            ...staged.diff,
            blocks: reversed,
          },
        }),
      );

      expect(rejected.message).toBe("Could not verify the signed repo diff.");
    }).pipe(Effect.provide(layers)),
  ));

it("verifies create operations by path and CID regardless of event order", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* SignedRepo.Signer;
      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const first = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record,
      });

      const current = yield* repositories.open({
        did,
        bytes: Option.some(first.snapshot),
      });

      const second = yield* current.stageCreate({
        collection,
        rkey: secondKey,
        record: {
          ...record,
          text: "Second signed text",
        },
      });

      const { diff } = yield* repositories.recover({
        did,
        signingKey: key.keyDid,
        previous: Option.none(),
        snapshot: second.snapshot,
      });

      const [firstOp, secondOp] = diff.ops;

      if (firstOp === undefined || secondOp === undefined)
        assert.fail("Expected both creates in the recovered diff.");

      const verified = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.none(),
        event: {
          ...diff,
          ops: [secondOp, firstOp],
        },
      });

      const opened = yield* repositories.open({
        did,
        bytes: Option.some(verified),
      });

      expect(Option.getOrUndefined(opened.head)?.cid).toEqual(
        second.diff.commit,
      );

      const duplicate = yield* Effect.flip(
        repositories.verify({
          did,
          signingKey: key.keyDid,
          previous: Option.none(),
          event: {
            ...diff,
            ops: [firstOp, firstOp],
          },
        }),
      );

      expect(duplicate.message).toBe(
        "The event operations do not match the verified repo diff.",
      );
    }).pipe(Effect.provide(layers)),
  ));

it("requires all record blocks in a recovery snapshot", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* SignedRepo.Signer;
      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const staged = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record,
      });

      const archive = yield* Car.read(staged.snapshot);

      const incomplete = yield* Car.write(
        archive.roots,
        Arr.filter(archive.blocks, ({ cid }) => !cid.equals(staged.recordCid)),
      );

      const rejected = yield* Effect.flip(
        repositories.recover({
          did,
          signingKey: key.keyDid,
          previous: Option.none(),
          snapshot: incomplete,
        }),
      );

      expect(rejected.message).toBe(
        "Could not verify the full repository snapshot.",
      );

      const recovered = yield* repositories.recover({
        did,
        signingKey: key.keyDid,
        previous: Option.none(),
        snapshot: staged.snapshot,
      });

      const verified = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.none(),
        event: recovered.diff,
      });

      const snapshot = yield* repositories.open({
        did,
        bytes: Option.some(verified),
      });

      expect(
        Option.getOrUndefined(snapshot.head)?.cid.equals(staged.diff.commit),
      ).toBe(true);
    }).pipe(Effect.provide(layers)),
  ));

it("verifies edits and deletes, preserves shared blocks, and recovers their net effect", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* SignedRepo.Signer;
      const empty = yield* repositories.open({ did, bytes: Option.none() });

      const first = yield* empty.stageCreate({
        collection,
        rkey: firstKey,
        record,
      });

      const one = yield* repositories.open({
        did,
        bytes: Option.some(first.snapshot),
      });

      const second = yield* one.stageCreate({
        collection,
        rkey: secondKey,
        record,
      });

      const two = yield* repositories.open({
        did,
        bytes: Option.some(second.snapshot),
      });

      const replacement = { ...record, text: "Edited text" };

      const edited = yield* two.stageUpdate({
        collection,
        rkey: firstKey,
        record: replacement,
      });

      expect(edited.diff.ops).toEqual([
        {
          action: "update",
          path: `${collection}/${firstKey}`,
          cid: edited.recordCid,
          prev: first.recordCid,
        },
      ]);

      const badEdit = yield* repositories
        .verify({
          did,
          signingKey: key.keyDid,
          previous: Option.some(second.snapshot),
          event: {
            ...edited.diff,
            ops: [
              {
                action: "update",
                path: `${collection}/${firstKey}`,
                cid: edited.recordCid,
                prev: edited.recordCid,
              },
            ],
          },
        })
        .pipe(Effect.flip);

      expect(badEdit.message).toBe(
        "The event operations do not match the verified repo diff.",
      );

      const verified = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.some(second.snapshot),
        event: structuredClone(edited.diff),
      });

      const current = yield* repositories.open({
        did,
        bytes: Option.some(verified),
      });

      const remaining = yield* current.getRecord({
        collection,
        rkey: secondKey,
      });

      expect(Option.getOrUndefined(remaining)?.cid).toEqual(first.recordCid);

      const removed = yield* current.stageDelete({
        collection,
        rkey: secondKey,
      });

      if (Option.isNone(removed)) assert.fail("Expected a signed delete.");

      expect(removed.value.diff.ops).toEqual([
        {
          action: "delete",
          path: `${collection}/${secondKey}`,
          cid: null,
          prev: second.recordCid,
        },
      ]);

      const final = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.some(verified),
        event: removed.value.diff,
      });

      const recovered = yield* repositories.recover({
        did,
        signingKey: key.keyDid,
        previous: Option.some(second.snapshot),
        snapshot: final,
      });

      expect(recovered.diff.ops).toEqual([
        ...edited.diff.ops,
        ...removed.value.diff.ops,
      ]);

      const replayed = yield* repositories.verify({
        did,
        signingKey: key.keyDid,
        previous: Option.some(second.snapshot),
        event: recovered.diff,
      });

      const head = yield* repositories.open({
        did,
        bytes: Option.some(replayed),
      });

      const found = yield* head.getRecord({ collection, rkey: firstKey });

      if (Option.isNone(found))
        assert.fail("Expected the edited record after replay.");

      expect(yield* decodeRecord(found.value.bytes)).toEqual(replacement);
      expect(yield* head.getRecord({ collection, rkey: secondKey })).toEqual(
        Option.none(),
      );
      expect(yield* head.stageDelete({ collection, rkey: secondKey })).toEqual(
        Option.none(),
      );
      expect(
        yield* head
          .stageUpdate({ collection, rkey: secondKey, record })
          .pipe(Effect.flip),
      ).toBeInstanceOf(SignedRepo.RecordNotFound);
    }).pipe(Effect.provide(layers)),
  ));

it("requires a signer only for staging and checks its account before signing", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SignedRepo.Repository;
      const open = repository.open({ did, bytes: Option.none() });
      expectTypeOf<Effect.Services<typeof open>>().toEqualTypeOf<never>();
      expectTypeOf<
        Effect.Services<ReturnType<typeof repository.verify>>
      >().toEqualTypeOf<never>();
      expectTypeOf<
        Effect.Services<ReturnType<typeof repository.recover>>
      >().toEqualTypeOf<never>();
      const view = yield* open;
      const target = { collection, rkey: firstKey };
      const create = view.stageCreate({ ...target, record });
      expectTypeOf<
        Effect.Services<typeof create>
      >().toEqualTypeOf<SignedRepo.Signer>();
      expectTypeOf<Effect.Error<typeof create>>().toEqualTypeOf<
        | SignedRepo.RepositoryError
        | SignedRepo.SigningError
        | SignedRepo.RecordAlreadyExists
      >();
      expectTypeOf<
        Effect.Services<ReturnType<typeof view.listRecords>>
      >().toEqualTypeOf<never>();
      expect(yield* view.getRecord(target)).toEqual(Option.none());
      const other = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";

      const wrong = SignedRepo.Signer.of({
        accountDid: other,
        keyDid: "did:key:test",
        jwtAlg: "ES256K",
        sign: Effect.fn("Test.sign")(() => Effect.die("must not sign")),
      });

      expect(
        yield* Effect.flip(
          create.pipe(Effect.provideService(SignedRepo.Signer, wrong)),
        ),
      ).toMatchObject({
        _tag: "RepoSigningError",
        reason: { _tag: "AccountMismatch", expected: did, actual: other },
      });
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("reports a native rejection without exposing provider details", () => {
  const sign = vi
    .fn<SignedRepo.Keypair["sign"]>()
    .mockRejectedValue("provider secret");

  const signer = SignedRepo.Signer.layerFromKeypair({
    accountDid: did,
    keypair: { did: () => "did:key:test", jwtAlg: "ES256K", sign },
  });

  return Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SignedRepo.Repository;
      const view = yield* repository.open({ did, bytes: Option.none() });

      const failure = yield* Effect.flip(
        view.stageCreate({ collection, rkey: firstKey, record }),
      );

      expect(sign).toHaveBeenCalledOnce();
      expect(failure).toMatchObject({
        _tag: "RepoSigningError",
        reason: { _tag: "Rejected" },
      });
      expect(failure).not.toHaveProperty("cause");
    }).pipe(Effect.provide([SignedRepo.Repository.layer, signer])),
  );
});

it("signs once per batch, keeps unchanged results and compares peer links by bytes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, diff } = yield* stageFirst;
      const archive = yield* Car.read(snapshot);
      const [root] = archive.roots;
      assert(root);
      expect(LexCbor.CidLinkEquivalence(root, diff.commit)).toBe(true);
      expectTypeOf(root.version).toEqualTypeOf<1>();
      expectTypeOf(root.code).toEqualTypeOf<0x55 | 0x71>();
      expectTypeOf(root.multihash.code).toEqualTypeOf<0x12>();

      const view = yield* repositories.open({
        did,
        bytes: Option.some(snapshot),
      });

      const signer = yield* SignedRepo.Signer;
      let calls = 0;

      const counting = SignedRepo.Signer.of({
        ...signer,
        sign: Effect.fn("Test.sign")((bytes: Uint8Array) => {
          calls++;

          return signer.sign(bytes);
        }),
      });

      const update = {
        action: "update",
        collection,
        rkey: firstKey,
        record,
      } as const;

      const create = {
        action: "create",
        collection,
        rkey: secondKey,
        record,
      } as const;

      const batch = view.stageWrites({ writes: [create, update] });
      expectTypeOf<
        Effect.Success<typeof batch>
      >().toEqualTypeOf<SignedRepo.StagedBatch>();
      expectTypeOf<
        Effect.Services<typeof batch>
      >().toEqualTypeOf<SignedRepo.Signer>();
      const duplicate = view.stageWrites({ writes: [create, create] });
      expect(
        yield* Effect.flip(
          duplicate.pipe(Effect.provideService(SignedRepo.Signer, counting)),
        ),
      ).toBeInstanceOf(SignedRepo.DuplicatePath);
      expect(calls).toBe(0);

      const staged = yield* batch.pipe(
        Effect.provideService(SignedRepo.Signer, counting),
      );

      expect(calls).toBe(1);
      expect(Arr.map(staged.results, (op) => op.action)).toEqual([
        "create",
        "update",
      ]);
      expect(Arr.map(staged.diff.ops, (op) => op.action)).toEqual(["create"]);
      const same = yield* view.stageWrites({ writes: [update] });
      expect(same.results[0].action).toBe("update");
      expect(same.diff.ops).toEqual([]);
    }).pipe(Effect.provide(layers)),
  ));

it("preserves signing failures and defects on initial and subsequent commits", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, key } = yield* stageFirst;

      const unavailable = new SignedRepo.SigningError({
        reason: SignedRepo.SigningReason.Unavailable(),
      });

      yield* Effect.forEach(
        [Option.none<Uint8Array>(), Option.some(snapshot)],
        Effect.fnUntraced(function* (bytes) {
          const view = yield* repositories.open({ did, bytes });

          const stage = view.stageCreate({
            collection,
            rkey: secondKey,
            record,
          });

          const failed = stage.pipe(
            Effect.provideService(SignedRepo.Signer, {
              ...key,
              sign: () => Effect.fail(unavailable),
            }),
          );

          expect(yield* Effect.flip(failed)).toBe(unavailable);

          const broken = stage.pipe(
            Effect.provideService(SignedRepo.Signer, {
              ...key,
              sign: () => Effect.die("provider defect"),
            }),
          );

          const exit = yield* Effect.exit(broken);
          assert(Exit.isFailure(exit));
          expect(Cause.squash(exit.cause)).toBe("provider defect");
          expect(
            yield* view.getRecord({ collection, rkey: secondKey }),
          ).toEqual(Option.none());
        }),
        { discard: true },
      );
    }).pipe(Effect.provide(layers)),
  ));

it("interrupts an in-flight signer and waits for its finalizer", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Latch.make();
      const closed = yield* Latch.make();
      const repository = yield* SignedRepo.Repository;
      const view = yield* repository.open({ did, bytes: Option.none() });

      const pending = view
        .stageCreate({ collection, rkey: firstKey, record })
        .pipe(
          Effect.provideService(SignedRepo.Signer, {
            accountDid: did,
            keyDid: "did:key:test",
            jwtAlg: "ES256K",
            sign: () =>
              started.open.pipe(
                Effect.andThen(Effect.never),
                Effect.ensuring(closed.open),
              ),
          }),
        );

      const fiber = yield* Effect.forkChild(pending);
      yield* started.await.pipe(Effect.timeout("3 seconds"));
      yield* Fiber.interrupt(fiber);
      expect(closed.isOpen()).toBe(true);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("retains a signer cleanup defect when staging is interrupted", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Latch.make();
      const repository = yield* SignedRepo.Repository;
      const view = yield* repository.open({ did, bytes: Option.none() });

      const pending = view
        .stageCreate({ collection, rkey: firstKey, record })
        .pipe(
          Effect.provideService(SignedRepo.Signer, {
            accountDid: did,
            keyDid: "did:key:test",
            jwtAlg: "ES256K",
            sign: () =>
              started.open.pipe(
                Effect.andThen(Effect.never),
                Effect.ensuring(Effect.die("cleanup defect")),
              ),
          }),
        );

      const fiber = yield* Effect.forkChild(pending);
      yield* started.await.pipe(Effect.timeout("3 seconds"));
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      assert(Exit.isFailure(exit));
      expect(Cause.hasInterrupts(exit.cause)).toBe(true);
      expect(Cause.squash(exit.cause)).toBe("cleanup defect");
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("rejects providers that identify an account as their key during layer construction", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const key = yield* signingKey;

      const invalid = SignedRepo.Signer.layerFromKeypair({
        accountDid: did,
        keypair: {
          did: () => did,
          jwtAlg: key.jwtAlg,
          sign: (bytes) => key.sign(bytes),
        },
      });

      expect(yield* Effect.flip(Layer.build(invalid))).toMatchObject({
        _tag: "SchemaError",
      });

      const provider = SignedRepo.Signer.layer({
        accountDid: did,
        keyDid: did,
        jwtAlg: key.jwtAlg,
        sign: Effect.fn("Test.sign")(() => Effect.die("must not sign")),
      });

      expect(yield* Effect.flip(Layer.build(provider))).toMatchObject({
        _tag: "SchemaError",
      });
    }).pipe(Effect.scoped),
  ));

it("keeps the account and write set selected at the start of each operation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, key } = yield* stageFirst;
      const options = { did, bytes: Option.some(snapshot) };

      const opening = yield* Effect.forkChild(repositories.open(options), {
        startImmediately: true,
      });

      options.did = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
      const view = yield* Fiber.join(opening);

      const writes: Arr.NonEmptyArray<SignedRepo.RecordWrite> = [
        { action: "create", collection, rkey: secondKey, record },
      ];

      const staging = yield* Effect.forkChild(view.stageWrites({ writes }), {
        startImmediately: true,
      });

      writes.push(
        ...Arr.makeBy(200, (i): SignedRepo.RecordWrite => ({
          action: "create",
          collection,
          rkey: String(i),
          record,
        })),
      );
      const batch = yield* Fiber.join(staging);
      expect(batch.diff.repo).toBe(did);
      expect(batch.results).toHaveLength(1);
      expect(batch.diff.ops).toHaveLength(1);
      expect(yield* Effect.flip(view.stageWrites({ writes }))).toMatchObject({
        _tag: "SignedRepositoryError",
        operation: "stage",
      });

      const oversized = {
        ...batch.diff,
        ops: Arr.makeBy(201, () => batch.results[0]),
      };

      const error = yield* Effect.flip(
        repositories.verify({
          did,
          previous: options.bytes,
          signingKey: key.keyDid,
          event: oversized,
        }),
      );

      expect(error).toMatchObject({ reason: { _tag: "InvalidData" } });
      expect(error.message).toContain("operation limit");
    }).pipe(Effect.provide(layers)),
  ));

it("binds the specified native key once even with provider metadata", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const a = yield* signingKey;
      const b = yield* signingKey;
      const provider = yield* SignedRepo.Signer;
      const accountDid = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
      let reads = 0;

      const options = {
        accountDid,
        provider,
        get keypair() {
          return ++reads === 1 ? a : b;
        },
      } as const;

      const context = yield* Layer.build(
        SignedRepo.Signer.layerFromKeypair(options),
      );

      const signer = Context.get(context, SignedRepo.Signer);
      expect(signer.accountDid).toBe(accountDid);
      expect(signer.keyDid).toBe(a.did());
      expect(reads).toBe(1);
      const repo = yield* SignedRepo.Repository;
      const empty = yield* repo.open({ did: accountDid, bytes: Option.none() });

      const { diff } = yield* empty
        .stageCreate({ collection, rkey: firstKey, record })
        .pipe(Effect.provideService(SignedRepo.Signer, signer));

      yield* repo.verify({
        did: accountDid,
        previous: Option.none(),
        signingKey: a.did(),
        event: diff,
      });
    }).pipe(Effect.scoped, Effect.provide(layers)),
  ));

it("reads and stages one path without loading an unrelated record block", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SignedRepo.Repository;
      const signer = yield* SignedRepo.Signer;
      const empty = yield* repository.open({ did, bytes: Option.none() });

      const initial = yield* empty.stageWrites({
        writes: [
          { action: "create", collection, rkey: firstKey, record },
          {
            action: "create",
            collection,
            rkey: secondKey,
            record: { ...record, text: "unrelated" },
          },
        ],
      });

      const archive = yield* Car.read(initial.snapshot);
      const other = initial.results[1]?.cid;
      assert.isDefined(other);
      assert.isNotNull(other);

      const view = yield* repository.openBlocks({
        did,
        root: Option.some(initial.diff.commit),
        get: (cid) =>
          cid.equals(other)
            ? Effect.die("Read an unrelated record")
            : Effect.succeed(archive.get(cid)),
      });

      const found = yield* Effect.fromOption(
        yield* view.getRecord({ collection, rkey: firstKey }),
      );

      expect(yield* decodeRecord(found.bytes)).toEqual(record);

      const update = yield* view.stageWrites({
        writes: [
          {
            action: "update",
            collection,
            rkey: firstKey,
            record: { ...record, text: "edited" },
          },
        ],
      });

      expect(
        Arr.some(update.added, ({ cid }) => cid.equals(update.diff.commit)),
      ).toBe(true);
      expect(Arr.some(update.removed, (cid) => cid.equals(found.cid))).toBe(
        true,
      );
      yield* repository.verify({
        did,
        signingKey: signer.keyDid,
        previous: Option.some(initial.snapshot),
        event: update.diff,
      });
    }).pipe(Effect.scoped, Effect.provide(layers)),
  ));

it("rejects a CID lookup that returns another valid commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, diff } = yield* stageFirst;
      const archive = yield* Car.read(snapshot);

      const view = yield* repositories.open({
        did,
        bytes: Option.some(snapshot),
      });

      const next = yield* view.stageCreate({
        collection,
        rkey: secondKey,
        record,
      });

      const failure = yield* Effect.flip(
        repositories.openBlocks({
          did,
          root: Option.some(next.diff.commit),
          get: () => Effect.succeed(archive.get(diff.commit)),
        }),
      );

      expect(failure).toMatchObject({
        _tag: "SignedRepositoryError",
        operation: "open",
      });
    }).pipe(Effect.scoped, Effect.provide(layers)),
  ));

it("interrupts the pending block lookup without closing the view", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, diff } = yield* stageFirst;
      const archive = yield* Car.read(snapshot);
      const started = yield* Latch.make();
      const closed = yield* Latch.make();
      const leaf = diff.ops[0]?.cid;
      assert.isDefined(leaf);

      const view = yield* repositories.openBlocks({
        did,
        root: Option.some(diff.commit),
        get: (cid) =>
          cid.equals(leaf) && !started.isOpen()
            ? started.open.pipe(
                Effect.andThen(Effect.never),
                Effect.ensuring(closed.open),
              )
            : Effect.succeed(archive.get(cid)),
      });

      const read = view.getRecord({ collection, rkey: firstKey });
      const fiber = yield* Effect.forkChild(read);
      yield* started.await.pipe(Effect.timeout("3 seconds"));

      const entries = yield* view.recordIndex;
      expect(Arr.map(entries, ({ path }) => path)).toEqual([
        collection + "/" + firstKey,
      ]);
      expect(closed.isOpen()).toBe(false);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      assert(Exit.isFailure(exit));
      expect(Cause.hasInterrupts(exit.cause)).toBe(true);
      expect(closed.isOpen()).toBe(true);
      expect(Option.isSome(yield* read)).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(layers)),
  ));

it("keeps lookup errors and defects distinct across the peer callback", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, diff } = yield* stageFirst;
      const root = Option.some(diff.commit);

      const failure = new SignedRepo.RepositoryError({
        operation: "read",
        message: "unavailable",
      });

      expect(
        yield* Effect.flip(
          repositories.openBlocks({
            did,
            root,
            get: () => Effect.fail(failure),
          }),
        ),
      ).toBe(failure);

      const exit = yield* Effect.exit(
        repositories.openBlocks({
          did,
          root,
          get: () => Effect.die("lookup defect"),
        }),
      );

      assert(Exit.isFailure(exit));
      expect(Cause.hasDies(exit.cause)).toBe(true);
      expect(Cause.squash(exit.cause)).toBe("lookup defect");
    }).pipe(Effect.scoped, Effect.provide(layers)),
  ));
