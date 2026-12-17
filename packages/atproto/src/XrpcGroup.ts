/**
 * Groups shared endpoint descriptors into the contract for an XRPC service.
 * Use {@link make} to assemble a group before supplying server handlers.
 */
import { Array as Arr, Option, Predicate } from "effect";
import { RequireAccount } from "./RequireAccount.js";
import type * as Xrpc from "./Xrpc.js";

type Endpoint = Xrpc.Query | Xrpc.Procedure;

type Operation = Endpoint | Xrpc.Subscription;

/**
 * A named contract with the concrete descriptors deployed together.
 */
export interface Group<
  Name extends string = string,
  Endpoints extends ReadonlyArray<Operation> = ReadonlyArray<Operation>,
  Protected extends Endpoint = Endpoint,
> {
  readonly name: Name;
  readonly endpoints: Endpoints;
  readonly protectedEndpoints: ReadonlyArray<Protected>;

  /**
   * Attach built-in account authentication to a unary endpoint in this group.
   */
  readonly middleware: <D extends Extract<Endpoints[number], Endpoint>>(
    endpoint: D,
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
    middleware: (endpoint, middleware) => {
      const registered = Arr.findFirst(
        endpoints,
        (candidate) => candidate === endpoint,
      );

      if (
        middleware !== RequireAccount ||
        Option.isNone(registered) ||
        Predicate.isTagged(registered.value, "Subscription")
      ) {
        throw new TypeError(
          `Invalid XRPC middleware attachment: ${endpoint.nsid}`,
        );
      }

      return group(
        name,
        endpoints,
        Arr.dedupe([...protectedEndpoints, endpoint]),
      );
    },
  };
}

/**
 * Assemble the operation descriptors for a deployed service.
 */
export const make = <
  const Name extends string,
  const Endpoints extends ReadonlyArray<Operation>,
>(
  name: Name,
  ...endpoints: Endpoints
): Group<Name, Endpoints, never> => group(name, endpoints, []);
