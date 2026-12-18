import { Car, LexCbor } from "effect-atproto";
import { PostCollection, TextPost } from "@repo/domain/Post";
import type { Commit } from "@repo/domain/RepoStream";
import type { TimelinePost } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Data,
  Effect,
  Option,
  Schema,
  String as Text,
} from "effect";

export class InvalidCommit extends Data.TaggedError("AppViewInvalidCommit")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const decodePost = Schema.decodeEffect(LexCbor.from(TextPost));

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

  const archive = yield* Car.read(event.blocks, { cborOnly: true }).pipe(
    Effect.mapError(
      (cause) =>
        new InvalidCommit({ message: "Could not read the Relay CAR.", cause }),
    ),
  );

  const [root] = archive.roots;

  if (!root?.equals(event.commit))
    return yield* new InvalidCommit({
      message: "The first CAR root differs from the event's commit CID.",
    });

  return yield* Effect.forEach(
    creates,
    Effect.fn("AppView.projectPost")(function* (op) {
      const block = archive.get(op.cid);

      if (Option.isNone(block))
        return yield* new InvalidCommit({
          message: "The CAR is missing the created post's block.",
        });

      const { text, createdAt } = yield* decodePost(block.value, {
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
