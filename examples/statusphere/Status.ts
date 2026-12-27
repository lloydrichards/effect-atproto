import { isSpaceSeparatedValue } from "@atproto/oauth-client-browser";
import { Repo, Xrpc, XrpcClient } from "@effect-atproto/core";
import {
  Array as Arr,
  Context,
  Data,
  DateTime,
  Effect,
  Result,
  Schema,
  String as Text,
} from "effect";
import { collections } from "./Lexicons";

export const Status = collections["dev.lloydrichards.statusphere.status"];

const createScope = "repo:" + Status.nsid + "?action=create";
export const scope = "atproto " + createScope;

const { createRecord, listRecords } = Repo.endpoints(Status);
const { records: entries } = listRecords.output.schema.fields;
const decodeEntry = Schema.decodeUnknownResult(entries.value);

// Decode each entry separately so an older record cannot invalidate the page.
const history = {
  ...listRecords,
  output: Xrpc.json(Schema.Struct({ records: Schema.Array(Schema.Unknown) })),
};

class OAuthError extends Data.TaggedError("OAuthError")<{
  readonly cause: unknown;
}> {}

export const oauth = <A>(request: (signal: AbortSignal) => PromiseLike<A>) => {
  const failed = (cause: unknown) => Effect.fail(new OAuthError({ cause }));

  return Effect.callback<A, OAuthError>((resume, signal) => {
    void request(signal).then(
      (value) => resume(Effect.succeed(value)),
      (cause: unknown) => resume(failed(cause)),
    );
  }).pipe(Effect.catchDefect(failed));
};

export class CurrentAccount extends Context.Service<
  CurrentAccount,
  Effect.Success<ReturnType<typeof XrpcClient.fromOAuthSession>>
>()("statusphere/CurrentAccount") {}

export const syncStatuses = Effect.fn("Status.syncStatuses")(function* (
  status?: string,
) {
  const { client, did: repo, origin, scope: granted } = yield* CurrentAccount;

  const canPost = isSpaceSeparatedValue(createScope, granted);
  const collection = Status.nsid;

  if (canPost && status !== undefined) {
    yield* client.procedure(createRecord, {
      input: {
        repo,
        collection,
        record: {
          $type: collection,
          status,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        },
      },
    });
  }

  const { records } = yield* XrpcClient.query(history, {
    origin,
    params: { repo, collection, limit: 10 },
  });

  return {
    canPost,
    records: Arr.filterMap(records, (entry) => {
      const decoded = decodeEntry(entry);

      return Result.isSuccess(decoded) &&
        Text.startsWith(decoded.success.uri, "at://" + repo + "/")
        ? Result.succeed(decoded.success.value)
        : Result.fail(undefined);
    }),
  };
});
