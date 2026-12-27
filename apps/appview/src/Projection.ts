import { AtUri, Car, LexCbor } from "@effect-atproto/core";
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

const decodeBlock = Schema.decodeEffect(LexCbor.from(Schema.Unknown));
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

  yield* Effect.forEach(
    ops,
    (op) =>
      Effect.gen(function* () {
        const uri = yield* Effect.fromResult(
          AtUri.record({ repo: event.repo, path: op.path }),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new InvalidCommit({ message: "Invalid record address.", cause }),
          ),
        );

        if (op.action === "delete") {
          deleted.push(uri);

          return;
        }

        const block = yield* Option.match(archive.get(op.cid), {
          onSome: Effect.succeed,
          onNone: () =>
            new InvalidCommit({
              message: "The CAR is missing the written post's block.",
            }),
        });

        // A broken block stops the checkpoint. A valid block that this text
        // view cannot display must also retire any previously visible version.
        const post = decodePost(yield* decodeBlock(block));

        if (
          Result.isFailure(post) ||
          "labels" in post.success ||
          Text.trim(post.success.text) === ""
        ) {
          deleted.push(uri);

          return;
        }

        const { text, createdAt } = post.success;

        posts.push({
          uri,
          cid: op.cid.toString(),
          author: event.repo,
          text,
          createdAt,
        });
      }),
    { discard: true },
  );

  return { posts, deleted };
});
