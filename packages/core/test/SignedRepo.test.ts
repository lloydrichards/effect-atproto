// https://atproto.com/specs/repository and https://atproto.com/specs/sync
import { Secp256k1Keypair } from "@atproto/crypto";
import { Array as Arr, Data, Effect, Equal, Option, Schema } from "effect";
import { assert, expect, it } from "vitest";
import { Car, LexCbor, Lexicon, SignedRepo } from "../src/index.js";
import { block, check, identify, parseLink } from "./support/properties.js";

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

it("stages readonly arrays and preserves native extensions through a collection edit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repository.open(did, Option.none());

      const post = Lexicon.collection(collection, {
        key: "tid",
        fields: { text: Schema.String, langs: Schema.Array(Schema.String) },
      });

      const input = {
        ...record,
        langs: ["en"],
        extra: { cells: [Uint8Array.of(1), 2n ** 56n] },
      } as const satisfies SignedRepo.RecordInput;

      const first = yield* empty.stageCreate(key, collection, firstKey, input);
      const current = yield* repository.open(did, Option.some(first.snapshot));
      const stored = yield* current.getRecord(collection, firstKey);
      assert(Option.isSome(stored));

      const decoded = yield* Schema.decodeEffect(LexCbor.from(post.record))(
        stored.value.bytes,
      );

      const replacement = yield* Schema.decodeEffect(SignedRepo.RecordInput)({
        ...decoded,
        text: "Edited",
      });

      const update = yield* current.stageUpdate(
        key,
        collection,
        firstKey,
        replacement,
      );

      const reopened = yield* repository.open(
        did,
        Option.some(update.snapshot),
      );

      const edited = yield* reopened.getRecord(collection, firstKey);
      assert(Option.isSome(edited));

      const result = yield* Schema.decodeEffect(
        LexCbor.from(SignedRepo.RecordInput),
      )(edited.value.bytes);

      expect(result).toEqual({ ...input, text: "Edited" });
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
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

it("preserves CID equivalence across signing, reopening and CBOR", () =>
  check(
    block,
    (input) =>
      Effect.gen(function* () {
        const repositories = yield* SignedRepo.Repository;
        const key = yield* signingKey;
        const empty = yield* repositories.open(did, Option.none());
        const ref = yield* identify(input);

        const staged = yield* empty.stageCreate(key, collection, firstKey, {
          ...record,
          embed: { ref, optional: undefined },
          data: { "/": input.bytes, bytes: input.bytes },
        });

        const reopened = yield* repositories.open(
          did,
          Option.some(staged.snapshot),
        );

        const stored = yield* reopened.getRecord(collection, firstKey);

        if (Option.isNone(reopened.head) || Option.isNone(stored)) return false;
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
          same(ref, embed.ref) &&
          Equal.equals(data.bytes, input.bytes) &&
          Equal.equals(data["/"], input.bytes) &&
          !same(commit, staged.recordCid)
        );
      }),
    20,
  ).pipe(Effect.provide(SignedRepo.Repository.layer), Effect.runPromise));

it("restores nested CID links in structured clones on create and update", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, Option.none());

      const ref = parseLink(
        "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
      );

      const post = { ...record, embeds: [{ ref }] };
      const copy = structuredClone(post);

      expect(Schema.is(SignedRepo.RecordInput)(copy)).toBe(false);

      const created = yield* empty.stageCreate(key, collection, firstKey, copy);

      const opened = yield* repositories.open(
        did,
        Option.some(created.snapshot),
      );

      const edited = { ...post, text: "Edited" };

      const updated = yield* opened.stageUpdate(
        key,
        collection,
        firstKey,
        structuredClone(edited),
      );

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
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("rejects unsupported nested links before signing creates and updates", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, Option.none());
      const first = yield* empty.stageCreate(key, collection, firstKey, record);
      const opened = yield* repositories.open(did, Option.some(first.snapshot));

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
      const empty = yield* repositories.open(did, Option.none());

      const oversized = yield* Effect.flip(
        empty.stageWrites(key, [
          { action: "create", collection, rkey: firstKey, record },
          {
            action: "create",
            collection,
            rkey: secondKey,
            record: { ...record, data: new Uint8Array(1_000_000) },
          },
        ]),
      );

      expect(oversized).toMatchObject({
        operation: "stage",
        message: "The record block exceeds the commit event size limit.",
      });

      const first = yield* empty.stageCreate(key, collection, firstKey, record);

      expect(empty.head).toEqual(Option.none());
      expect(yield* empty.getRecord(collection, firstKey)).toEqual(
        Option.none(),
      );

      const initial = yield* repositories.verify(
        did,
        key.did(),
        Option.none(),
        first.diff,
      );

      const head = yield* repositories.open(
        did,
        Option.some(first.snapshot),
        Option.some(first.diff.commit.toString()),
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
        Option.some(initial),
        second.diff,
      );

      expect(yield* head.getRecord(collection, secondKey)).toEqual(
        Option.none(),
      );
      expect(second.diff.since).toBe(first.diff.rev);
      expect(second.diff.prevData).toEqual(
        Option.getOrUndefined(head.head)?.data,
      );

      const next = yield* repositories.open(
        did,
        Option.some(received),
        Option.some(second.diff.commit.toString()),
      );

      const found = yield* next.getRecord(
        collection,
        secondKey,
        second.recordCid.toString(),
      );

      if (Option.isNone(found))
        assert.fail("The verified snapshot is missing the staged record.");

      expect(found.value.cid.equals(second.recordCid)).toBe(true);
      expect(yield* decodeRecord(found.value.bytes)).toEqual(record);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

const stageFirst = Effect.gen(function* () {
  const repositories = yield* SignedRepo.Repository;
  const key = yield* signingKey;
  const empty = yield* repositories.open(did, Option.none());

  const { snapshot, diff } = yield* empty.stageCreate(
    key,
    collection,
    firstKey,
    record,
  );

  return { repositories, key, snapshot, diff };
});

it("distinguishes an unchecked head from an explicitly empty or pinned head", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, snapshot, diff } = yield* stageFirst;
      const bytes = Option.some(snapshot);
      const pin = Option.some(diff.commit.toString());

      const empty = yield* repositories.open(did, Option.none(), Option.none());
      const loaded = yield* repositories.open(did, bytes);

      expect(empty.head).toEqual(Option.none());
      expect(Option.map(loaded.head, (head) => head.cid)).toEqual(
        Option.some(diff.commit),
      );
      expect(diff.since).toBeNull();
      expect(
        yield* loaded.getRecord(collection, firstKey, "different"),
      ).toEqual(Option.none());
      expect(
        yield* Effect.flip(repositories.open(did, bytes, Option.none())),
      ).toMatchObject({ operation: "open" });
      expect(
        yield* Effect.flip(repositories.open(did, Option.none(), pin)),
      ).toMatchObject({ operation: "open" });
      expect(
        yield* Effect.flip(
          repositories.open(did, bytes, Option.some("different")),
        ),
      ).toMatchObject({ operation: "open" });
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("rejects a duplicate key in a reopened snapshot", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { repositories, key, snapshot } = yield* stageFirst;
      const opened = yield* repositories.open(did, Option.some(snapshot));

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
        repositories.verify(did, other.did(), Option.none(), diff),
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
              repositories.verify(did, key.did(), Option.none(), {
                ...diff,
                ops,
              }),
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
      const empty = yield* repositories.open(did, Option.none());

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

      const verified = yield* repositories.verify(
        did,
        key.did(),
        Option.none(),
        {
          ...staged.diff,
          blocks,
        },
      );

      expect(
        Option.getOrUndefined(
          (yield* repositories.open(did, Option.some(verified))).head,
        )?.cid,
      ).toEqual(staged.diff.commit);
      expect(
        Option.getOrUndefined(
          (yield* repositories.open(did, Option.some(blocks))).head,
        )?.cid,
      ).toEqual(staged.diff.commit);

      const reversed = yield* Car.write(
        [staged.recordCid, staged.diff.commit],
        archive.blocks,
      );

      const rejected = yield* Effect.flip(
        repositories.verify(did, key.did(), Option.none(), {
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
      const empty = yield* repositories.open(did, Option.none());
      const first = yield* empty.stageCreate(key, collection, firstKey, record);

      const current = yield* repositories.open(
        did,
        Option.some(first.snapshot),
      );

      const second = yield* current.stageCreate(key, collection, secondKey, {
        ...record,
        text: "Second signed text",
      });

      const { diff } = yield* repositories.recover(
        did,
        key.did(),
        Option.none(),
        second.snapshot,
      );

      const [firstOp, secondOp] = diff.ops;

      if (firstOp === undefined || secondOp === undefined)
        assert.fail("Expected both creates in the recovered diff.");

      const verified = yield* repositories.verify(
        did,
        key.did(),
        Option.none(),
        {
          ...diff,
          ops: [secondOp, firstOp],
        },
      );

      const opened = yield* repositories.open(did, Option.some(verified));

      expect(Option.getOrUndefined(opened.head)?.cid).toEqual(
        second.diff.commit,
      );

      const duplicate = yield* Effect.flip(
        repositories.verify(did, key.did(), Option.none(), {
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
      const empty = yield* repositories.open(did, Option.none());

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
        repositories.recover(did, key.did(), Option.none(), incomplete),
      );

      expect(rejected.message).toBe(
        "Could not verify the full repository snapshot.",
      );

      const recovered = yield* repositories.recover(
        did,
        key.did(),
        Option.none(),
        staged.snapshot,
      );

      const verified = yield* repositories.verify(
        did,
        key.did(),
        Option.none(),
        recovered.diff,
      );

      const snapshot = yield* repositories.open(did, Option.some(verified));

      expect(
        Option.getOrUndefined(snapshot.head)?.cid.equals(staged.diff.commit),
      ).toBe(true);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));

it("verifies edits and deletes, preserves shared blocks, and recovers their net effect", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKey;
      const empty = yield* repositories.open(did, Option.none());
      const first = yield* empty.stageCreate(key, collection, firstKey, record);
      const one = yield* repositories.open(did, Option.some(first.snapshot));
      const second = yield* one.stageCreate(key, collection, secondKey, record);
      const two = yield* repositories.open(did, Option.some(second.snapshot));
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
        .verify(did, key.did(), Option.some(second.snapshot), {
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
        Option.some(second.snapshot),
        structuredClone(edited.diff),
      );

      const current = yield* repositories.open(did, Option.some(verified));
      const remaining = yield* current.getRecord(collection, secondKey);

      expect(Option.getOrUndefined(remaining)?.cid).toEqual(first.recordCid);

      const removed = yield* current.stageDelete(key, collection, secondKey);

      if (Option.isNone(removed)) assert.fail("Expected a signed delete.");

      expect(removed.value.diff.ops).toEqual([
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
        Option.some(verified),
        removed.value.diff,
      );

      const recovered = yield* repositories.recover(
        did,
        key.did(),
        Option.some(second.snapshot),
        final,
      );

      expect(recovered.diff.ops).toEqual([
        ...edited.diff.ops,
        ...removed.value.diff.ops,
      ]);

      const replayed = yield* repositories.verify(
        did,
        key.did(),
        Option.some(second.snapshot),
        recovered.diff,
      );

      const head = yield* repositories.open(did, Option.some(replayed));
      const found = yield* head.getRecord(collection, firstKey);

      if (Option.isNone(found))
        assert.fail("Expected the edited record after replay.");

      expect(yield* decodeRecord(found.value.bytes)).toEqual(replacement);
      expect(yield* head.getRecord(collection, secondKey)).toEqual(
        Option.none(),
      );
      expect(yield* head.stageDelete(key, collection, secondKey)).toEqual(
        Option.none(),
      );
      expect(
        yield* head
          .stageUpdate(key, collection, secondKey, record)
          .pipe(Effect.flip),
      ).toBeInstanceOf(SignedRepo.RecordNotFound);
    }).pipe(Effect.provide(SignedRepo.Repository.layer)),
  ));
