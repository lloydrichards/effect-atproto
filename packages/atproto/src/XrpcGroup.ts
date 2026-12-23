/**
 * Group the XRPC endpoints served together by an application. Use
 * {@link make} to assemble the descriptors and `.middleware` to select
 * the queries and procedures that require account authentication.
 *
 * Pass the resulting group to both {@link XrpcServer.handlers} and
 * {@link XrpcServer.layer}. A client can call each descriptor directly.
 *
 * ## Quickstart
 *
 * **Example** (Require an account for writes while keeping reads public)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { RequireAccount, Xrpc, XrpcBody, XrpcGroup } from "effect-atproto";
 *
 * const list = Xrpc.query("com.example.notes.list", {
 *   output: XrpcBody.json(Schema.Struct({ notes: Schema.Array(Schema.String) })),
 * });
 * const create = Xrpc.procedure("com.example.notes.create", {
 *   input: XrpcBody.json(Schema.Struct({ text: Schema.String })),
 * });
 *
 * const notes = XrpcGroup.make("notes", list, create)
 *   .middleware(create, RequireAccount);
 * ```
 */

import { invalidDefinition } from "./internal/definition.js";
import { Array as Arr, Option, Predicate } from "effect";
import { RequireAccount } from "./RequireAccount.js";
import type { Endpoint, Operation, SingleOperation } from "./XrpcTypes.js";

/**
 * A named set of descriptors and the account protection policy for those
 * endpoints. Calling `.middleware(endpoint, RequireAccount)` returns a new
 * group. The original group keeps its previous policy.
 *
 * **Details**
 *
 * Protected handlers can read {@link CurrentAccount} after authentication.
 * The application still decides which operations that account may perform.
 *
 * **Gotchas**
 *
 * Pass the same descriptor object you gave {@link make}. A copy with the
 * same NSID fails the identity check. The built-in middleware accepts
 * queries and procedures only.
 */
export interface Group<
  Name extends string = string,
  Endpoints extends ReadonlyArray<Operation> = ReadonlyArray<Operation>,
  in out Protected extends Endpoint = never,
> {
  readonly name: Name;
  readonly endpoints: Endpoints;
  readonly protectedEndpoints: ReadonlyArray<Protected>;

  /**
   * Return a group that authenticates this query or procedure with
   * `RequireAccount`. Repeating the same attachment keeps one entry.
   */
  readonly middleware: <D extends Extract<Endpoints[number], Endpoint>>(
    endpoint: SingleOperation<D>,
    middleware: typeof RequireAccount,
  ) => Group<Name, Endpoints, Protected | D>;
}

function group<
  Name extends string,
  Endpoints extends ReadonlyArray<Operation>,
  Protected extends Endpoint,
>(
  name: Name,
  endpoints: Endpoints,
  protectedEndpoints: ReadonlyArray<Protected>,
): Group<Name, Endpoints, Protected> {
  return {
    name,
    endpoints,
    protectedEndpoints,
    middleware: <D extends Extract<Endpoints[number], Endpoint>>(
      endpoint: SingleOperation<D>,
      middleware: typeof RequireAccount,
    ) => {
      const registered = Arr.findFirst(
        endpoints,
        (candidate) => candidate === endpoint,
      );

      if (
        middleware !== RequireAccount ||
        Option.isNone(registered) ||
        Predicate.isTagged(registered.value, "Subscription")
      ) {
        return invalidDefinition(
          `Invalid XRPC middleware attachment: ${endpoint.nsid}`,
        );
      }

      return group<Name, Endpoints, Protected | D>(
        name,
        endpoints,
        Arr.dedupe([...protectedEndpoints, endpoint]),
      );
    },
  };
}

/**
 * Assemble a group from the supplied endpoint descriptors. All endpoints
 * start public. Use `.middleware` on the returned {@link Group} to
 * protect a query or procedure with {@link RequireAccount}.
 *
 * **Details**
 *
 * Choose a distinct group name for each set of handlers in the same
 * Effect context. The name identifies the handler service. Each route
 * uses the endpoint's NSID under `/xrpc/`.
 *
 * **Example** (Group repository queries with a subscription)
 *
 * ```ts
 * import { Sync, XrpcGroup } from "effect-atproto";
 *
 * const sync = XrpcGroup.make(
 *   "sync",
 *   Sync.getLatestCommit,
 *   Sync.getRepo,
 *   Sync.subscribeRepos,
 * );
 * ```
 */
export const make = <
  const Name extends string,
  const Endpoints extends ReadonlyArray<Operation>,
>(
  name: Name,
  ...endpoints: Endpoints
): Group<Name, Endpoints> => group(name, endpoints, []);
