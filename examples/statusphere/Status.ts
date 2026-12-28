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

class HistoryReadFailed extends Data.TaggedError("HistoryReadFailed")<{
  readonly posted: boolean;
  readonly cause: unknown;
}> {}

export class CurrentAccount extends Context.Service<
  CurrentAccount,
  XrpcClient.OAuthAccount
>()("statusphere/CurrentAccount") {}

export const syncStatuses = Effect.fn("Status.syncStatuses")(function* (
  status?: string,
) {
  const { client, did: repo, origin, scope: granted } = yield* CurrentAccount;

  const canPost = isSpaceSeparatedValue(createScope, granted);
  const collection = Status.nsid;

  const posting = canPost && status !== undefined;

  if (posting) {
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
  }).pipe(
    Effect.mapError(
      (cause) => new HistoryReadFailed({ posted: posting, cause }),
    ),
  );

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
