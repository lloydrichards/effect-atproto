import { decode } from "@atproto/lex-cbor";
import { readCarWithRoot } from "@atproto/repo";
import { PostCollection, TextPost } from "@repo/domain/Post";
import type { Commit } from "@repo/domain/RepoStream";
import type { TimelinePost } from "@repo/domain/Timeline";
import { Array as Arr, Data, Effect, Schema, String as Text } from "effect";

export class InvalidCommit extends Data.TaggedError("AppViewInvalidCommit")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const decodePost = Schema.decodeUnknownEffect(TextPost);

/**
 * Read each new text post from the CAR diff supplied by the trusted Relay.
 */
export const projectPosts = Effect.fn("AppView.projectPosts")(function* (
  event: Commit,
) {
  const creates = Arr.filter(event.ops, (op) =>
    Text.startsWith(op.path, `${PostCollection}/`),
  );

  if (creates.length === 0) return [];

  const { root, blocks } = yield* Effect.tryPromise({
    try: () => readCarWithRoot(event.blocks),
    catch: (cause) =>
      new InvalidCommit({ message: "Could not read the Relay CAR.", cause }),
  });

  if (!root.equals(event.commit))
    return yield* new InvalidCommit({
      message: "The CAR root differs from the event's commit CID.",
    });

  return yield* Effect.forEach(
    creates,
    Effect.fn("AppView.projectPost")(function* (op) {
      const bytes = blocks.get(op.cid);

      if (bytes === undefined)
        return yield* new InvalidCommit({
          message: "The CAR is missing the created post's block.",
        });

      const record = yield* Effect.try({
        try: () => decode(bytes),
        catch: (cause) =>
          new InvalidCommit({
            message: "Could not decode the post's record block.",
            cause,
          }),
      });

      const { text, createdAt } = yield* decodePost(record, {
        onExcessProperty: "error",
      });

      return {
        uri: "at://" + event.repo + "/" + op.path,
        cid: String(op.cid),
        author: event.repo,
        text,
        createdAt,
      } satisfies TimelinePost;
    }),
  );
});
