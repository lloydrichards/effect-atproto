// https://atproto.com/specs/repository and https://atproto.com/specs/sync
import { Secp256k1Keypair } from "@atproto/crypto";
import { Array as Arr, Data, Effect, Equal, Schema } from "effect";
import { expect, it } from "vitest";
import { Car, LexCbor, SignedRepo } from "../src/index.js";
import { block, check, identify } from "./support/properties.js";

class KeyCreationError extends Data.TaggedError("KeyCreationError")<{
  readonly cause: unknown;
}> {}

const signingKey = Effect.tryPromise({
  try: () => Secp256k1Keypair.create(),
  catch: (cause) => new KeyCreationError({ cause }),
});

const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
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

it("preserves CID equivalence across signing, reopening and CBOR", () =>
  check(
    block,
    (input) =>
      Effect.gen(function* () {
        const repositories = yield* SignedRepo.Repository;
        const key = yield* signingKey;
        const empty = yield* repositories.open(did, null);
        const ref = yield* identify(input);

        const staged = yield* empty.stageCreate(key, collection, firstKey, {
          ...record,
          embed: { ref, optional: undefined },
          data: { "/": input.bytes, bytes: input.bytes },
        });

        const reopened = yield* repositories.open(did, staged.snapshot);
        const stored = yield* reopened.getRecord(collection, firstKey);

        if (!reopened.head || !stored) return false;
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

        const { embed, data } = yield* Schema.decodeEffect(post)(stored.bytes);
        const same = Schema.toEquivalence(LexCbor.CidLink);

        return (
          same(commit, reopened.head.cid) &&
          same(commit, decoded) &&
          same(staged.recordCid, stored.cid) &&
          same(ref, embed.ref) &&
          Equal.equals(data.bytes, input.bytes) &&
          Equal.equals(data["/"], input.bytes) &&
          !same(commit, staged.recordCid)
        );
      }).pipe(Effect.provide(SignedRepo.Repository.layer)),
    20,
  ));

it("rejects unsupported nested links before signing creates and updates", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, null);
      const first = yield* empty.stageCreate(key, collection, firstKey, record);
      const opened = yield* repositories.open(did, first.snapshot);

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
        empty.stageCreate(key, collection, firstKey, invalid),
      );

      const update = yield* Effect.flip(
        opened.stageUpdate(key, collection, firstKey, invalid),
      );

      for (const error of [create, update]) {
        expect(error).toBeInstanceOf(SignedRepo.RepositoryError);
        expect(error).toMatchObject({ operation: "stage" });
      }
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("stages and verifies successive snapshots without changing earlier views", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, null);
      const first = yield* empty.stageCreate(key, collection, firstKey, record);

      expect(empty.head).toBeNull();
      expect(yield* empty.getRecord(collection, firstKey)).toBeNull();

      const initial = yield* repositories.verify(
        did,
        key.did(),
        null,
        first.diff,
      );

      const head = yield* repositories.open(
        did,
        first.snapshot,
        first.diff.commit.toString(),
      );

      const second = yield* head.stageCreate(
        key,
        collection,
        secondKey,
        record,
      );

      const received = yield* repositories.verify(
        did,
        key.did(),
        initial,
        second.diff,
      );

      expect(yield* head.getRecord(collection, secondKey)).toBeNull();
      expect(second.diff.since).toBe(first.diff.rev);
      expect(second.diff.prevData).toEqual(head.head?.data);

      const next = yield* repositories.open(
        did,
        received,
        second.diff.commit.toString(),
      );

      const found = yield* next.getRecord(
        collection,
        secondKey,
        second.recordCid.toString(),
      );

      if (found === null)
        return yield* Effect.die(
          "The verified snapshot is missing the staged record.",
        );

      expect(found.cid.equals(second.recordCid)).toBe(true);
      expect(yield* decodeRecord(found.bytes)).toEqual(record);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

const stageFirst = Effect.gen(function* () {
  const repositories = yield* SignedRepo.Repository;
  const key = yield* signingKey;
  const empty = yield* repositories.open(did, null);

  const { snapshot, diff } = yield* empty.stageCreate(
    key,
    collection,
    firstKey,
    record,
  );

  return { repositories, key, snapshot, diff };
});

it("rejects a duplicate key in a reopened snapshot", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, key, snapshot } = yield* stageFirst;
      const opened = yield* repositories.open(did, snapshot);

      const duplicate = yield* Effect.flip(
        opened.stageCreate(key, collection, firstKey, record),
      );

      expect(duplicate).toBeInstanceOf(SignedRepo.RecordAlreadyExists);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("rejects a diff signed by a different key", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, diff } = yield* stageFirst;
      const other = yield* signingKey;

      const signature = yield* Effect.flip(
        repositories.verify(did, other.did(), null, diff),
      );

      expect(signature).toMatchObject({
        operation: "verify",
        message: "Could not verify the signed repo diff.",
      });
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("rejects advertised writes that differ from the verified operations", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, key, diff } = yield* stageFirst;
      const [op] = diff.ops;

      if (!op) return yield* Effect.die("Missing advertised create.");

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
              repositories.verify(did, key.did(), null, { ...diff, ops }),
            );

            expect(advertised).toMatchObject({
              operation: "verify",
              message:
                "The event operations do not match the verified repo diff.",
            });
          }),
        { discard: true },
      );
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("uses the first CAR root as the repository commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, null);

      const staged = yield* empty.stageCreate(
        key,
        collection,
        firstKey,
        record,
      );

      const archive = yield* Car.read(staged.diff.blocks);

      const blocks = yield* Car.write(
        [staged.diff.commit, staged.recordCid],
        archive.blocks,
      );

      const verified = yield* repositories.verify(did, key.did(), null, {
        ...staged.diff,
        blocks,
      });

      expect((yield* repositories.open(did, verified)).head?.cid).toEqual(
        staged.diff.commit,
      );
      expect((yield* repositories.open(did, blocks)).head?.cid).toEqual(
        staged.diff.commit,
      );

      const reversed = yield* Car.write(
        [staged.recordCid, staged.diff.commit],
        archive.blocks,
      );

      const rejected = yield* Effect.flip(
        repositories.verify(did, key.did(), null, {
          ...staged.diff,
          blocks: reversed,
        }),
      );

      expect(rejected.message).toBe("Could not verify the signed repo diff.");
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("verifies create operations by path and CID regardless of event order", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, null);
      const first = yield* empty.stageCreate(key, collection, firstKey, record);
      const current = yield* repositories.open(did, first.snapshot);

      const second = yield* current.stageCreate(key, collection, secondKey, {
        ...record,
        text: "Second signed text",
      });

      const { diff } = yield* repositories.recover(
        did,
        key.did(),
        null,
        second.snapshot,
      );

      const [firstOp, secondOp] = diff.ops;

      if (firstOp === undefined || secondOp === undefined)
        return yield* Effect.die(
          "Expected both creates in the recovered diff.",
        );

      const verified = yield* repositories.verify(did, key.did(), null, {
        ...diff,
        ops: [secondOp, firstOp],
      });

      const opened = yield* repositories.open(did, verified);

      expect(opened.head?.cid).toEqual(second.diff.commit);

      const duplicate = yield* Effect.flip(
        repositories.verify(did, key.did(), null, {
          ...diff,
          ops: [firstOp, firstOp],
        }),
      );

      expect(duplicate.message).toBe(
        "The event operations do not match the verified repo diff.",
      );
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("requires all record blocks in a recovery snapshot", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, null);

      const staged = yield* empty.stageCreate(
        key,
        collection,
        firstKey,
        record,
      );

      const archive = yield* Car.read(staged.snapshot);

      const incomplete = yield* Car.write(
        archive.roots,
        Arr.filter(archive.blocks, ({ cid }) => !cid.equals(staged.recordCid)),
      );

      const rejected = yield* Effect.flip(
        repositories.recover(did, key.did(), null, incomplete),
      );

      expect(rejected.message).toBe(
        "Could not verify the full repository snapshot.",
      );

      const recovered = yield* repositories.recover(
        did,
        key.did(),
        null,
        staged.snapshot,
      );

      const verified = yield* repositories.verify(
        did,
        key.did(),
        null,
        recovered.diff,
      );

      const snapshot = yield* repositories.open(did, verified);

      expect(snapshot.head?.cid.equals(staged.diff.commit)).toBe(true);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("verifies edits and deletes, preserves shared blocks, and recovers their net effect", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, null);
      const first = yield* empty.stageCreate(key, collection, firstKey, record);
      const one = yield* repositories.open(did, first.snapshot);
      const second = yield* one.stageCreate(key, collection, secondKey, record);
      const two = yield* repositories.open(did, second.snapshot);
      const replacement = { ...record, text: "Edited text" };

      const edited = yield* two.stageUpdate(
        key,
        collection,
        firstKey,
        replacement,
      );

      expect(edited.diff.ops).toEqual([
        {
          action: "update",
          path: `${collection}/${firstKey}`,
          cid: edited.recordCid,
          prev: first.recordCid,
        },
      ]);

      const badEdit = yield* repositories
        .verify(did, key.did(), second.snapshot, {
          ...edited.diff,
          ops: [
            {
              action: "update",
              path: `${collection}/${firstKey}`,
              cid: edited.recordCid,
              prev: edited.recordCid,
            },
          ],
        })
        .pipe(Effect.flip);

      expect(badEdit.message).toBe(
        "The event operations do not match the verified repo diff.",
      );

      const verified = yield* repositories.verify(
        did,
        key.did(),
        second.snapshot,
        structuredClone(edited.diff),
      );

      const current = yield* repositories.open(did, verified);
      const remaining = yield* current.getRecord(collection, secondKey);

      expect(remaining?.cid).toEqual(first.recordCid);

      const removed = yield* current.stageDelete(key, collection, secondKey);

      if (removed === null)
        return yield* Effect.die("Expected a signed delete.");

      expect(removed.diff.ops).toEqual([
        {
          action: "delete",
          path: `${collection}/${secondKey}`,
          cid: null,
          prev: second.recordCid,
        },
      ]);

      const final = yield* repositories.verify(
        did,
        key.did(),
        verified,
        removed.diff,
      );

      const recovered = yield* repositories.recover(
        did,
        key.did(),
        second.snapshot,
        final,
      );

      expect(recovered.diff.ops).toEqual([
        ...edited.diff.ops,
        ...removed.diff.ops,
      ]);

      const replayed = yield* repositories.verify(
        did,
        key.did(),
        second.snapshot,
        recovered.diff,
      );

      const head = yield* repositories.open(did, replayed);
      const found = yield* head.getRecord(collection, firstKey);

      if (found === null)
        return yield* Effect.die("Expected the edited record after replay.");

      expect(yield* decodeRecord(found.bytes)).toEqual(replacement);
      expect(yield* head.getRecord(collection, secondKey)).toBeNull();
      expect(yield* head.stageDelete(key, collection, secondKey)).toBeNull();
      expect(
        yield* head
          .stageUpdate(key, collection, secondKey, record)
          .pipe(Effect.flip),
      ).toBeInstanceOf(SignedRepo.RecordNotFound);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));
