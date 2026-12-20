import { PostTraceAction } from "@repo/domain/PostTrace";
import { Schema } from "effect";

const traceReference = {
  ...PostTraceAction.fields,
  spanId: Schema.String,
};

/** Identifies an accepted write and the exact post version to look for in the timeline. */
export const PublishedTrace = Schema.Struct({
  ...traceReference,
  status: Schema.Literal("accepted"),
  uri: Schema.String,
  cid: Schema.String,
});

/** Identifies a failed Create post attempt without attaching its error details. */
export const FailedPostTrace = Schema.Struct({
  ...traceReference,
  status: Schema.Literal("failed"),
});

/** Associates a Create post attempt with the account that submitted it. */
export const RecentPostTrace = Schema.Union([
  Schema.Struct({ ...PublishedTrace.fields, handle: Schema.String }),
  Schema.Struct({ ...FailedPostTrace.fields, handle: Schema.String }),
]);
