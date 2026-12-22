// SDK policy for binding account checks to specific XRPC descriptors.
import { Effect, type Layer, Schema } from "effect";
import { expect, expectTypeOf, it } from "vitest";
import {
  CurrentAccount,
  RequireAccount,
  Xrpc,
  XrpcBody,
  XrpcGroup,
  XrpcServer,
} from "../src/index.js";

const read = Xrpc.query("com.example.notes.status", {
  output: XrpcBody.json(Schema.Struct({ ready: Schema.Boolean })),
});

const write = Xrpc.procedure("com.example.notes.write", {});
const readStatus = () => Effect.succeed({ ready: true });
const resolveAccount = () => Effect.asVoid(CurrentAccount);

it("rejects middleware for a different descriptor with the same NSID", () => {
  const group = XrpcGroup.make("notes", read);
  const copy = Xrpc.query(read.nsid, { output: read.output });
  expect(() => group.middleware(copy, RequireAccount)).toThrow(
    expect.objectContaining({ name: "TypeError" }),
  );
});

it("requires one concrete operation for each middleware and handler binding", () => {
  const other = Xrpc.query("com.example.notes.other", { output: read.output });

  const choose = (endpoint: typeof read | typeof other) => {
    const group = XrpcGroup.make("dynamic", read, other);

    // @ts-expect-error -- One runtime choice cannot protect both routes.
    group.middleware(endpoint, RequireAccount);

    return XrpcServer.handlers(group, (builder) =>
      // @ts-expect-error -- A single binding cannot implement both routes.
      builder.handle(endpoint, readStatus),
    );
  };

  expectTypeOf(choose).toBeFunction();
});

const status = () => Effect.as(CurrentAccount, { ready: true });

it("requires a concrete group protection policy when registering handlers", () => {
  const group = XrpcGroup.make("both", read, write);
  const readOnly = group.middleware(read, RequireAccount);
  const writeOnly = group.middleware(write, RequireAccount);
  const both = readOnly.middleware(write, RequireAccount);

  const handlers = XrpcServer.handlers(both, (builder) =>
    builder.handle(read, status).handle(write, resolveAccount),
  );

  expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<never>();

  const invalid = (flag: boolean) => {
    const selected = flag ? readOnly : writeOnly;
    const optional = flag ? writeOnly : group;

    // @ts-expect-error -- Choosing a policy at runtime does not protect both endpoints.
    XrpcServer.handlers<typeof selected, never>(selected, (builder) =>
      builder.handle(read, status).handle(write, resolveAccount),
    );

    // @ts-expect-error -- A protected group must remain distinct from its public base.
    XrpcServer.handlers<typeof optional, never>(optional, (builder) =>
      builder.handle(read, readStatus).handle(write, resolveAccount),
    );

    const publicGroup: XrpcGroup.Group<"both", typeof group.endpoints> = group;

    return XrpcServer.handlers<typeof publicGroup, never>(
      publicGroup,
      (builder) =>
        // @ts-expect-error -- A group annotation cannot grant account access.
        builder.handle(read, readStatus).handle(write, resolveAccount),
    );
  };

  expectTypeOf(invalid).toBeFunction();
});
