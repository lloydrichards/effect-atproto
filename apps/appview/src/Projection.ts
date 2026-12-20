import { decode } from "@atproto/lex-cbor";
import { Car } from "effect-atproto";
import { FeedPost, PostCollection } from "@repo/domain/Post";
import type { Commit } from "@repo/domain/RepoStream";
import type { TimelinePost } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Data,
  Effect,
  Option,
  Result,
  Schema,
  String as Text,
} from "effect";

export class InvalidCommit extends Data.TaggedError("AppViewInvalidCommit")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

// Verified record extensions may contain signed 64-bit integers. The CBOR
// decoder preserves them as bigint, outside the SDK's JSON-safe LexValue.
const decodeBlock = (bytes: Uint8Array) =>
  Effect.try({
    try: () => decode(bytes),
    catch: (cause) =>
      new InvalidCommit({
        message: "Could not decode the written post.",
        cause,
      }),
  });

const decodePost = Schema.decodeUnknownResult(FeedPost.record);

/**
 * Project text-post upserts and removals from a commit verified by the Relay.
 */
export const projectPosts = Effect.fn("AppView.projectPosts")(function* (
  event: Commit,
) {
  const ops = Arr.filter(event.ops, (op) =>
    Text.startsWith(op.path, `${PostCollection}/`),
  );

  if (ops.length === 0) return { posts: [], deleted: [] };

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

  const posts: Array<TimelinePost> = [];
  const deleted: Array<string> = [];

  for (const op of ops) {
    const uri = `at://${event.repo}/${op.path}`;

    if (op.action === "delete") {
      deleted.push(uri);
      continue;
    }

    const block = archive.get(op.cid);

    if (Option.isNone(block))
      return yield* new InvalidCommit({
        message: "The CAR is missing the written post's block.",
      });

    // A broken block stops the checkpoint. A valid block that this text
    // view cannot display must also retire any previously visible version.
    const post = decodePost(yield* decodeBlock(block.value));

    if (
      Result.isFailure(post) ||
      "labels" in post.success ||
      Text.trim(post.success.text) === ""
    ) {
      deleted.push(uri);
      continue;
    }

    const { text, createdAt } = post.success;

    posts.push({
      uri,
      cid: op.cid.toString(),
      author: event.repo,
      text,
      createdAt,
    });
  }

  return { posts, deleted };
});
