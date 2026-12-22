/**
 * The shared repo-event contract used by the public PDS and Relay streams.
 */
import { Sync, Syntax, type SignedRepo, type Xrpc } from "effect-atproto";
import { Array as Arr, Schema } from "effect";

/** Validates the timezone-bearing datetime used in repo records and events. */
export const RepoTimestamp = Syntax.Datetime;

const CoreSubscribeRepos = Sync.subscribeRepos;
const CoreCommit = CoreSubscribeRepos.message["#commit"];

/**
 * Download the demo PDS's full committed repository snapshot as CAR v1.
 */
export const getRepo: Omit<typeof Sync.getRepo, "errors"> & {
  readonly errors: readonly [
    ...typeof Sync.getRepo.errors,
    "InvalidRequest",
    "InternalServerError",
  ];
} = {
  ...Sync.getRepo,
  errors: [...Sync.getRepo.errors, "InvalidRequest", "InternalServerError"],
};

/** Validates a commit emitted by the demo PDS or Relay. */
export const Commit = CoreCommit.mapFields((fields) => ({
  ...fields,
  seq: fields.seq.check(Schema.isGreaterThan(0)),
  repo: fields.repo.pipe(Schema.decodeTo(Schema.String)),
  ops: fields.ops.pipe(
    Schema.refine(
      (ops): ops is SignedRepo.RepoDiff["ops"] =>
        Arr.every(ops, (op) =>
          op.action === "delete"
            ? op.cid === null
            : (op.action === "create" || op.action === "update") &&
              op.cid !== null,
        ),
      {
        description:
          "create and update operations with a CID or delete operations with a null CID",
      },
    ),
  ),
  rebase: Schema.Literal(false),
  tooBig: Schema.Literal(false),
}));

/** A sequenced commit with its signed commit CID, record operations, and CAR diff. */
export type Commit = typeof Commit.Type;

/** A provider's sequenced account status, including the optional reason for inactivity. */
export const Account = CoreSubscribeRepos.message["#account"].mapFields(
  (fields) => ({
    ...fields,
    seq: fields.seq.check(Schema.isGreaterThan(0)),
  }),
);

/** A signed repository head that can confirm an unchanged snapshot after reactivation. */
export const SyncEvent = CoreSubscribeRepos.message["#sync"].mapFields(
  (fields) => ({
    ...fields,
    seq: fields.seq.check(Schema.isGreaterThan(0)),
  }),
);

/**
 * Follow verified commits, account status, and signed head confirmations.
 * Omit the cursor to follow only new events. Informational messages have no sequence.
 */
export const subscribeRepos = {
  ...CoreSubscribeRepos,
  params: CoreSubscribeRepos.params.mapFields((fields) => ({
    ...fields,
    cursor: Schema.optionalKey(
      fields.cursor.schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  })),
  message: {
    "#commit": Commit,
    "#account": Account,
    "#sync": SyncEvent,
    "#info": CoreSubscribeRepos.message["#info"],
  },
  errors: [...CoreSubscribeRepos.errors, "InternalServerError"],
} as const;

/** A replayable Relay message with its own downstream sequence. */
export type RelayEvent = Exclude<
  Xrpc.SubscriptionMessage<typeof subscribeRepos>,
  { readonly _tag: "#info" }
>;
