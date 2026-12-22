/**
 * Groups shared endpoint descriptors into the contract for an XRPC service.
 * Use {@link make} to assemble a group before supplying server handlers.
 */
import { invalidDefinition } from "./internal/definition.js";
import { Array as Arr, Option, Predicate } from "effect";
import { RequireAccount } from "./RequireAccount.js";
import type { Endpoint, Operation, SingleOperation } from "./XrpcTypes.js";

/**
 * A named contract with the concrete descriptors deployed together.
 * Its protection policy starts empty and is fixed by each middleware attachment.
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
   * Attach built-in account authentication to one concrete unary endpoint in this group.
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
 * Assemble the operation descriptors for a deployed service.
 */
export const make = <
  const Name extends string,
  const Endpoints extends ReadonlyArray<Operation>,
>(
  name: Name,
  ...endpoints: Endpoints
): Group<Name, Endpoints> => group(name, endpoints, []);
