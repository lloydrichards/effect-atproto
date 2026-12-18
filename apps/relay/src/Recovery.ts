/**
 * Download the configured PDS's current snapshot for verified Relay catch-up.
 */
import { Identity, SignedRepo, XrpcClient } from "effect-atproto";
import { getRepo } from "@repo/domain/RepoStream";
import { Effect, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { RejectedCommit, type RelaySource } from "./Verify.js";

const maxSnapshotBytes = 16 * 1024 * 1024;

const tooLarge = () =>
  new RejectedCommit({
    message: "The recovery snapshot exceeds the Relay size limit.",
  });

const downloadSnapshot = Effect.fn("Relay.downloadSnapshot")(
  function* (source: RelaySource) {
    const client = yield* XrpcClient;

    const did = yield* Schema.decodeUnknownEffect(Identity.Did)(
      source.did,
    ).pipe(
      Effect.mapError(
        (cause) =>
          new RejectedCommit({
            message: "Invalid upstream account DID.",
            cause,
          }),
      ),
    );

    const download = yield* client.query(getRepo, {
      origin: source.origin,
      params: { did },
    });

    if (
      download.contentLength !== undefined &&
      download.contentLength > maxSnapshotBytes
    )
      return yield* tooLarge();

    const chunks: Array<Uint8Array> = [];
    let size = 0;

    yield* Stream.runForEach(download.body, (bytes) =>
      Effect.suspend(() => {
        size += bytes.byteLength;

        if (size > maxSnapshotBytes) return Effect.fail(tooLarge());

        chunks.push(bytes);

        return Effect.void;
      }),
    );

    const snapshot = new Uint8Array(size);
    let offset = 0;

    for (const chunk of chunks) {
      snapshot.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return snapshot;
  },
  Effect.scoped,
  Effect.provideService(FetchHttpClient.RequestInit, {
    redirect: "error",
    credentials: "omit",
  }),
  Effect.timeout("8 seconds"),
);

/** Fully verify an upstream snapshot and derive its transition from the last saved head. */
export const backfill = Effect.fn("Relay.backfill")(function* (
  source: RelaySource & { readonly signingKey: string },
  previous: Uint8Array | null,
) {
  const repositories = yield* SignedRepo.Repository;
  const snapshot = yield* downloadSnapshot(source);

  return yield* repositories.recover(
    source.did,
    source.signingKey,
    previous,
    snapshot,
  );
});
