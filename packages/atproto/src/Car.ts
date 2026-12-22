/**
 * Read and write buffered AT Protocol CAR v1 archives with {@link read} and
 * {@link write}. Both operations validate the block hashes and declared roots.
 */
import { Array as Arr, Data, Effect, Option, Schema } from "effect";
import {
  cidLength,
  decodeCid,
  cidString,
  isCborCid,
  isCidForBytes,
  isDaslCid,
} from "./internal/cid.js";
import * as LexCbor from "./LexCbor.js";

/**
 * CAR framing or content verification failed. `offset` is the byte offset
 * of the header or block section that failed.
 */
export class DecodeError extends Data.TaggedError("CarDecodeError")<{
  readonly offset: number;
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * A CAR could not be encoded. `cid` identifies the failing block or root when
 * the error is about a particular link.
 */
export class EncodeError extends Data.TaggedError("CarEncodeError")<{
  readonly message: string;
  readonly cid?: string;
  readonly cause?: unknown;
}> {}

/**
 * The wire bytes addressed by one CAR block's content identifier.
 */
export interface Block {
  readonly cid: LexCbor.CidLink;
  readonly bytes: Uint8Array;
}

/**
 * The declared roots and CID-indexed blocks of a verified archive.
 */
export interface Archive {
  /**
   * Root links in header order. In a repository CAR, the first is the commit.
   */
  readonly roots: ReadonlyArray<DaslCid>;

  /**
   * The verified blocks in archive order, with duplicate CIDs collapsed.
   * Treat their byte views as read-only.
   */
  readonly blocks: ReadonlyArray<Block>;

  /**
   * Find the block bytes for a CID. Treat the returned byte view as read-only.
   */
  readonly get: (cid: LexCbor.CidLink) => Option.Option<Uint8Array>;
}

type DaslCid = typeof DaslLink.Type;

const DaslLink = LexCbor.CidLink.pipe(
  Schema.refine(isDaslCid, { expected: "a DASL CID link" }),
);

const Header = LexCbor.from(
  Schema.Struct({
    version: Schema.Literal(1),
    roots: Schema.Array(DaslLink),
  }),
);

const decodeHeader = Schema.decodeEffect(Header);
const encodeHeader = Schema.encodeEffect(Header);

const readSection = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  offset: number,
) {
  let length = 0;
  let start = offset;

  for (let shift = 0; shift < 53; shift += 7) {
    const byte = bytes[start++];

    if (byte === undefined) break;

    length += (byte & 0x7f) * 2 ** shift;

    if (length > bytes.length - start) break;

    if ((byte & 0x80) === 0) {
      if (byte === 0) break;

      const end = start + length;

      return { section: bytes.subarray(start, end), end };
    }
  }

  return yield* new DecodeError({
    offset,
    message: "Invalid or truncated CAR section length.",
  });
});

/**
 * Read a complete AT Protocol CAR v1 buffer. Verify each block's SHA-256 hash and
 * confirm that every declared root has a block. The archive uses views into
 * `bytes`, which callers must keep read-only. Pass `cborOnly: true` to
 * require DAG-CBOR roots and blocks for a repository archive. Repository
 * signature and tree validation belong to the repository consumer.
 */
export const read = Effect.fn("Car.read")(function* (
  bytes: Uint8Array,
  options: { readonly cborOnly?: boolean } = {},
): Effect.fn.Return<Archive, DecodeError> {
  const { section: header, end } = yield* readSection(bytes, 0);

  const { roots } = yield* decodeHeader(header).pipe(
    Effect.mapError(
      (cause) =>
        new DecodeError({ offset: 0, message: "Invalid CAR header.", cause }),
    ),
  );

  if (options.cborOnly && !Arr.every(roots, isCborCid))
    return yield* new DecodeError({
      offset: 0,
      message: "Expected DAG-CBOR root CIDs.",
    });

  const blocks = new Map<string, Block>();

  let offset = end;

  while (offset < bytes.length) {
    const { section, end: sectionEnd } = yield* readSection(bytes, offset);

    const decoded = decodeCid(section.subarray(0, cidLength));

    if (Option.isNone(decoded))
      return yield* new DecodeError({
        offset,
        message: "Invalid CAR block CID.",
      });

    const cid = decoded.value;

    if (options.cborOnly && !isCborCid(cid))
      return yield* new DecodeError({
        offset,
        message: "Expected a DAG-CBOR block CID.",
      });

    const block = section.subarray(cidLength);

    const valid = yield* isCidForBytes(cid, block).pipe(
      Effect.mapError(
        ({ cause }) =>
          new DecodeError({
            offset,
            message: "Could not hash the CAR block.",
            cause,
          }),
      ),
    );

    if (!valid)
      return yield* new DecodeError({
        offset,
        message: `The CAR block bytes do not match ${cid.toString()}.`,
      });

    blocks.set(cid.toString(), { cid, bytes: block });
    offset = sectionEnd;
  }

  const missingRoot = Arr.findFirst(
    roots,
    (root) => !blocks.has(root.toString()),
  );

  if (Option.isSome(missingRoot))
    return yield* new DecodeError({
      offset: 0,
      message: `The CAR is missing its declared root ${missingRoot.value.toString()}.`,
    });

  return {
    roots,
    blocks: Arr.fromIterable(blocks.values()),
    get: (cid) => Option.fromNullishOr(blocks.get(cidString(cid))?.bytes),
  };
});

const lengthPrefix = (length: number): Uint8Array => {
  const bytes: Array<number> = [];
  let rest = length;

  while (rest >= 128) {
    bytes.push((rest % 128) | 0x80);
    rest = Math.floor(rest / 128);
  }

  bytes.push(rest);

  return Uint8Array.from(bytes);
};

/**
 * Encode a CAR v1 buffer in the supplied root and block order. Every root
 * must appear in `blocks`. The writer requires DASL CIDs and checks the bytes
 * of each block against its CID. Keep the input bytes read-only while writing.
 */
export const write = Effect.fn("Car.write")(function* (
  roots: ReadonlyArray<LexCbor.CidLink>,
  blocks: Iterable<Block>,
): Effect.fn.Return<Uint8Array, EncodeError> {
  if (!Arr.every(roots, isDaslCid))
    return yield* new EncodeError({ message: "Expected DASL root CIDs." });

  const header = yield* encodeHeader({ version: 1, roots }).pipe(
    Effect.mapError(
      (cause) =>
        new EncodeError({ message: "Could not encode the CAR header.", cause }),
    ),
  );

  const chunks = [lengthPrefix(header.byteLength), header];
  const present = new Set<string>();

  yield* Effect.forEach(
    blocks,
    ({ cid, bytes }) => {
      if (!isDaslCid(cid))
        return Effect.fail(
          new EncodeError({ message: "Expected a DASL block CID." }),
        );

      const id = cidString(cid);

      return isCidForBytes(cid, bytes).pipe(
        Effect.mapError(
          ({ cause }) =>
            new EncodeError({
              cid: id,
              message: "Could not hash the CAR block.",
              cause,
            }),
        ),
        Effect.flatMap((valid) => {
          if (!valid)
            return Effect.fail(
              new EncodeError({
                cid: id,
                message: "The CAR block bytes do not match their CID.",
              }),
            );

          present.add(id);
          chunks.push(
            lengthPrefix(cidLength + bytes.byteLength),
            cid.bytes,
            bytes,
          );

          return Effect.void;
        }),
      );
    },
    { discard: true },
  );

  const missingRoot = Arr.findFirst(
    roots,
    (root) => !present.has(cidString(root)),
  );

  if (Option.isSome(missingRoot))
    return yield* new EncodeError({
      cid: cidString(missingRoot.value),
      message: "The CAR is missing a declared root.",
    });

  const allocate = () => {
    const length = Arr.reduce(
      chunks,
      0,
      (total, chunk) => total + chunk.byteLength,
    );

    const output = new Uint8Array(length);
    let offset = 0;

    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return output;
  };

  return yield* Effect.try({
    try: allocate,
    catch: (cause) =>
      new EncodeError({ message: "Could not allocate the CAR buffer.", cause }),
  });
});
