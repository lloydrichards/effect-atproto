import { PostTraceAttributes, PostTraceSpan } from "@repo/domain/PostTrace";
import { getTimeline } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Effect,
  Layer,
  Predicate,
  Record as Rec,
  Result,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpSerialization, OtlpTracer } from "effect/observability";

const nsids = ["com.atproto.repo.createRecord", getTimeline.nsid];
const operations = new Set(nsids);
const paths = new Set(Arr.map(nsids, (nsid) => "/xrpc/" + nsid));

const attributes = new Set<string>(PostTraceAttributes);

const linkAttributes = new Set([
  "app.timeline.trigger",
  "app.timeline.outcome",
]);

const tracedFunctions = new Set<string>([
  ...Rec.values(PostTraceSpan),
  "BrowserLogin.publish",
  "RequireAccount.protect",
  "Pds.verifyOAuth",
  "PdsRepository.sendCommit",
  "SignedRepo.open",
  "SignedRepo.stageCreate",
  "SignedRepo.verify",
  "sql.transaction",
  "Relay.verifyIncrement",
  "Relay.verifyCommit",
  "Relay.receiveCommit",
  "RelayStore.append",
  "RelayStore.sendCommit",
  "AppView.receiveCommit",
  "AppView.projectPosts",
  "AppViewStore.apply",
  "AppView.getTimeline",
  "AppViewStore.timeline",
]);

const selectSpan = (span: OtlpTracer.ScopeSpan["spans"][number]) => {
  const operation = Arr.some(
    span.attributes,
    ({ key, value }) =>
      Predicate.isString(value.stringValue) &&
      ((key === "url.path" && paths.has(value.stringValue)) ||
        (key === "xrpc.nsid" && operations.has(value.stringValue))),
  );

  if (!operation && !tracedFunctions.has(span.name)) return Result.failVoid;

  return Result.succeed({
    ...span,
    status: { code: span.status.code },
    attributes: Arr.filter(span.attributes, ({ key }) => attributes.has(key)),
    events: [],
    links:
      span.name === PostTraceSpan.observed
        ? Arr.map(span.links, (link) => ({
            ...link,
            attributes: Arr.filter(link.attributes, ({ key }) =>
              linkAttributes.has(key),
            ),
          }))
        : [],
  });
};

const Serialization = Layer.effect(
  OtlpSerialization.OtlpSerialization,
  Effect.map(OtlpSerialization.OtlpSerialization, (serialization) => ({
    ...serialization,
    traces: (data) =>
      serialization.traces({
        resourceSpans: Arr.map(data.resourceSpans, (resource) => ({
          ...resource,
          // The Activity panel uses operation names, timings, and commit IDs.
          // Strip URLs, headers, and exception details before export.
          scopeSpans: Arr.map(resource.scopeSpans, (scope) => ({
            ...scope,
            spans: Arr.filterMap(scope.spans, selectSpan),
          })),
        })),
      }),
  })),
).pipe(Layer.provide(OtlpSerialization.layerJson));

/**
 * Exports the demo spans from a Bun service when OTLP tracing is configured.
 */
export const serverPostTelemetry = (serviceName: string) =>
  OtlpTracer.layerFromConfig({ resource: { serviceName } }).pipe(
    Layer.provide([FetchHttpClient.layer, Serialization]),
  );

/**
 * Exports browser spans over the same-origin OTLP endpoint.
 */
export const browserPostTelemetry = (origin: string) =>
  OtlpTracer.layer({
    url: origin + "/__telemetry/v1/traces",
    resource: { serviceName: "browser" },
    exportInterval: "300 millis",
  }).pipe(Layer.provide([FetchHttpClient.layer, Serialization]));
