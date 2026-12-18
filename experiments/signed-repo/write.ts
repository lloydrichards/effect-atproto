import { Secp256k1Keypair } from "@atproto/crypto";
import {
  BlockMap,
  blocksToCarFile,
  MemoryBlockstore,
  Repo,
  WriteOpAction,
} from "@atproto/repo";
import { Effect } from "effect";
import { Car } from "../../packages/atproto/src/index.js";
import { attempt, collection, did, record, rkey } from "./fixture.js";

const write = (name: string, data: Uint8Array | string) =>
  attempt(`Write ${name}`, () =>
    Bun.write(new URL(`dist/${name}`, import.meta.url), data),
  );

const program = Effect.gen(function* () {
  const signingKey = yield* attempt("Generate signing key", () =>
    Secp256k1Keypair.create(),
  );
  const wrongKey = yield* attempt("Generate alternate key", () =>
    Secp256k1Keypair.create(),
  );
  const storage = new MemoryBlockstore();
  const empty = yield* attempt("Create repository", () =>
    Repo.create(storage, did, signingKey),
  );
  const repo = yield* attempt("Apply post write", () =>
    empty.applyWrites(
      { action: WriteOpAction.Create, collection, rkey, record },
      signingKey,
    ),
  );

  const path = `${collection}/${rkey}`;
  const recordCid = yield* attempt("Look up record CID", () =>
    repo.data.get(path),
  );
  if (recordCid === null)
    return yield* Effect.die(`Write did not create ${path}`);

  // This store belongs to a single, fresh repository with one record.
  // Export the committed blocks with the signed commit CID as the CAR root.
  const full = yield* Car.write([repo.cid], storage.blocks);

  const missing = new BlockMap(storage.blocks);
  missing.delete(recordCid);
  const incomplete = yield* attempt("Export CAR with omitted block", () =>
    blocksToCarFile(repo.cid, missing),
  );

  const replacement = new BlockMap();
  const replacementCid = yield* attempt("Encode alternate record", () =>
    replacement.add({ ...record, text: "A different post." }),
  );
  const replacementBytes = replacement.get(replacementCid);
  if (replacementBytes === undefined)
    return yield* Effect.die("Could not encode altered record");
  const altered = new BlockMap(storage.blocks);
  altered.set(recordCid, replacementBytes);
  const corrupt = yield* attempt("Export CAR with altered block", () =>
    blocksToCarFile(repo.cid, altered),
  );

  yield* Effect.all([
    write("post.car", full),
    write("missing-record.car", incomplete),
    write("altered-record.car", corrupt),
    write("signing-key.txt", signingKey.did()),
    write("wrong-key.txt", wrongKey.did()),
  ]);
  yield* Effect.log(
    `Exported ${storage.blocks.size} blocks (${full.byteLength} bytes)`,
    {
      atUri: `at://${did}/${path}`,
      commitCid: repo.cid.toString(),
      treeCid: repo.commit.data.toString(),
      recordCid: recordCid.toString(),
      revision: repo.commit.rev,
    },
  );
});

await Effect.runPromise(program);
