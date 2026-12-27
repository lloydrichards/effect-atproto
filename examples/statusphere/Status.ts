import {
  isSpaceSeparatedValue,
  type OAuthSession,
} from "@atproto/oauth-client-browser";
import { Lexicon, Repo, Syntax, Xrpc, XrpcClient } from "@effect-atproto/core";
import {
  Array as Arr,
  Data,
  DateTime,
  Effect,
  Result,
  Schema,
  String as Text,
} from "effect";

const utf8 = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export const Status = Lexicon.collection(
  "dev.lloydrichards.statusphere.status",
  {
    key: "tid",
    fields: {
      status: Schema.String.check(
        Schema.makeFilter(
          (text) =>
            text.isWellFormed() &&
            utf8.encode(text).length <= 32 &&
            Arr.fromIterable(graphemes.segment(text)).length === 1,
          { description: "one grapheme of at most 32 UTF-8 bytes" },
        ),
      ),
      createdAt: Syntax.Datetime,
    },
  },
);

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

export const syncStatuses = Effect.fn("Status.syncStatuses")(function* (
  reader: XrpcClient.Client,
  session: OAuthSession,
  status?: string,
) {
  const { aud, scope: granted } = yield* oauth(() => session.getTokenInfo());
  const canPost = isSpaceSeparatedValue(createScope, granted);
  const repo = session.did;
  const collection = Status.nsid;

  if (canPost && status !== undefined) {
    // Keep the absolute URL pinned to the original PDS across token refresh.
    const resource: {
      fetchHandler(
        url: string,
        init: RequestInit,
      ): ReturnType<OAuthSession["fetchHandler"]>;
    } = session;

    const client = yield* XrpcClient.fromSession({
      origin: aud,
      send: (url, init) => oauth(() => resource.fetchHandler(url, init)),
    });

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

  const { records } = yield* reader.query(history, {
    origin: aud,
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
