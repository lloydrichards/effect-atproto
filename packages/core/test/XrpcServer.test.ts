// https://atproto.com/specs/xrpc
import {
  type Fetch,
  web,
  type WebFixtureError,
  withXrpcClient,
} from "./support/http.js";
import {
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Logger,
  Option,
  Predicate,
  References,
  Ref,
  Result,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
} from "effect/http";
import { expect, expectTypeOf, it, vi } from "vitest";
import { Xrpc, XrpcClient, XrpcServer } from "../src/index.js";

const defaultLimit = Effect.succeed(20);

const ListParams = Schema.Struct({
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 250 })).pipe(
    Schema.withDecodingDefaultKey(defaultLimit),
    Schema.withConstructorDefault(defaultLimit),
  ),
  tags: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  view: Schema.optionalKey(Schema.Literals(["brief", "full"])),
  order: Schema.optionalKey(Schema.Enum({ Newest: 1, Oldest: 2 })),
  thread: Schema.optionalKey(
    Schema.TemplateLiteral(["thread-", Schema.Finite]),
  ),
});

const Note = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  tags: Schema.Array(Schema.String),
});

type Note = typeof Note.Type;

const listNotes = Xrpc.query("com.example.notes.listNotes", {
  params: ListParams,
  output: Xrpc.json(Schema.Struct({ notes: Schema.Array(Note) })),
});

const createNote = Xrpc.procedure("com.example.notes.createNote", {
  input: Xrpc.json(Note),
  errors: ["NoteAlreadyExists"],
});

const Notes = XrpcServer.group("notes", listNotes, createNote);

class NotesStore extends Context.Service<
  NotesStore,
  Ref.Ref<ReadonlyArray<Note>>
>()("test/NotesStore") {}

const origin = "https://notes.test";
const listPath = "/xrpc/com.example.notes.listNotes";
const createPath = "/xrpc/com.example.notes.createNote";
const note = { id: "note-1", text: "Hello", tags: ["effect"] };

const readNotes = Effect.fnUntraced(function* (
  params: XrpcServer.Request<typeof listNotes>["params"],
  queries: Array<typeof ListParams.Type>,
) {
  queries.push(params);
  const store = yield* NotesStore;
  const notes = yield* Ref.get(store);
  const tags = params.tags;

  const filtered =
    tags === undefined
      ? notes
      : Arr.filter(notes, (entry) =>
          Arr.some(tags, (tag) => entry.tags.includes(tag)),
        );

  return { notes: Arr.take(filtered, params.limit) };
});

const saveNote = Effect.fnUntraced(function* (input: Note) {
  const store = yield* NotesStore;

  const created = yield* Ref.modify(store, (notes) =>
    Arr.some(notes, (entry) => entry.id === input.id)
      ? [false, notes]
      : [true, [...notes, input]],
  );

  return yield* created
    ? Effect.void
    : Effect.fail(XrpcServer.error("NoteAlreadyExists"));
});

const notesRoutes = (queries: Array<typeof ListParams.Type>) =>
  XrpcServer.layer(Notes, (builder) =>
    builder
      .handle(listNotes, ({ params }) => readNotes(params, queries))
      .handle(createNote, ({ input }) => saveNote(input), {
        errorStatus: { NoteAlreadyExists: 409 },
      }),
  );

const withNotes = <A, E, R>(
  test: (fixture: {
    readonly raw: (
      path: string,
      init?: RequestInit,
    ) => Effect.Effect<Response, WebFixtureError>;
    readonly sent: ReadonlyArray<Request>;
    readonly queries: ReadonlyArray<typeof ListParams.Type>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sent: Array<Request> = [];
      const queries: Array<typeof ListParams.Type> = [];

      const routes = notesRoutes(queries).pipe(
        Layer.provide(
          Layer.effect(NotesStore, Ref.make<ReadonlyArray<Note>>([])),
        ),
        Layer.provide(HttpServer.layerServices),
      );

      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(routes)),
        (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
      );

      const transport: Fetch = (input, init) => {
        const request = new Request(input, init);
        expect(new URL(request.url).origin).toBe(origin);
        sent.push(request.clone());

        return app.handler(request);
      };

      const raw = (path: string, init?: RequestInit) =>
        web(() => app.handler(new Request(new URL(path, origin), init)));

      return yield* test({ raw, sent, queries }).pipe(
        withXrpcClient,
        Effect.provideService(FetchHttpClient.Fetch, transport),
      );
    }),
  );

it("creates a note with a void procedure and lists it through shared descriptors", () =>
  Effect.runPromise(
    withNotes(({ sent, queries }) =>
      Effect.gen(function* () {
        const xrpc = yield* XrpcClient.Client;
        const create = xrpc.procedure(createNote, { origin, input: note });
        expectTypeOf(create).toEqualTypeOf<
          Effect.Effect<void, XrpcClient.UnaryError<"NoteAlreadyExists">>
        >();
        expectTypeOf(
          listNotes.nsid,
        ).toEqualTypeOf<"com.example.notes.listNotes">();
        expect(yield* create).toBeUndefined();

        const list = yield* xrpc.query(listNotes, {
          origin,
          params: { tags: ["effect", "typescript"] },
        });

        expect(list).toEqual({ notes: [note] });
        expect(queries).toEqual([
          { limit: 20, tags: ["effect", "typescript"] },
        ]);

        const [post, get] = sent;
        expect(post?.method).toBe("POST");
        expect(post?.url).toBe(origin + createPath);
        expect(post?.headers.get("content-type")).toBe("application/json");
        expect(post && (yield* web(() => post.json()))).toEqual(note);

        expect(get?.method).toBe("GET");
        const url = new URL(get?.url ?? origin);
        expect(url.pathname).toBe(listPath);
        expect(url.searchParams.get("limit")).toBe("20");
        expect(url.searchParams.getAll("tags")).toEqual([
          "effect",
          "typescript",
        ]);
        yield* xrpc.query(listNotes, {
          origin,
          params: { limit: 20, tags: ["effect", "typescript"] },
        });
        expect(sent[2]?.url).toBe(get?.url);
      }),
    ),
  ));

const responseJson = (response: Response) => web(() => response.json());

it("reports a handler defect internally and returns only a generic server error", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const group = XrpcServer.group("broken", listNotes);

        const routes = XrpcServer.layer(group, (builder) =>
          builder.handle(listNotes, () => Effect.die("private failure")),
        );

        const app = yield* HttpRouter.toHttpEffect(routes);

        const logs: Array<unknown> = [];

        const logger = Logger.make(({ message, fiber }) => {
          if (Arr.ensure(message).includes("private failure"))
            logs.push(fiber.getRef(References.CurrentLogAnnotations));
        });

        const response = yield* app.pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(new Request(new URL(listPath, origin))),
          ),
          Effect.withLogger(logger),
        );

        expect(response.status).toBe(500);
        expect(
          Predicate.isTagged(response.body, "Uint8Array") &&
            new TextDecoder().decode(response.body.body),
        ).toBe('{"error":"InternalServerError"}');
        expect(logs).toMatchObject([{ nsid: listNotes.nsid }]);
      }),
    ),
  ));

it("applies the server default and validates raw query values before running the handler", () =>
  Effect.runPromise(
    withNotes(({ raw, queries }) =>
      Effect.gen(function* () {
        const singleton = yield* raw(`${listPath}?tags=effect`);
        expect(singleton.status).toBe(200);
        const paddedInteger = yield* raw(`${listPath}?limit=0009`);
        expect(paddedInteger.status).toBe(200);

        const options = yield* raw(
          `${listPath}?view=brief&order=2&thread=thread-42`,
        );

        expect(options.status).toBe(200);

        const rejected = yield* Effect.forEach(
          [
            "limit=10&limit=20",
            "limit=1e1",
            "limit=10.0",
            "limit=%2B10",
            "limit=10junk",
            "limit=9007199254740992",
            "limit=",
            "limit=251",
            "view=unknown",
            "order=3",
            "thread=thread-missing",
          ],
          (query) => raw(`${listPath}?${query}`),
        );

        const failures = yield* Effect.forEach(rejected, responseJson);

        for (const response of rejected) expect(response.status).toBe(400);

        for (const failure of failures)
          expect(failure).toEqual({ error: "InvalidRequest" });

        expect(queries).toEqual([
          { limit: 20, tags: ["effect"] },
          { limit: 9 },
          { limit: 20, view: "brief", order: 2, thread: "thread-42" },
        ]);
      }),
    ),
  ));

it("returns an empty success and independently checks the declared error on the wire and in the client", () =>
  Effect.runPromise(
    withNotes(({ raw }) =>
      Effect.gen(function* () {
        const post = raw(createPath, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"id":"note-1","text":"Hello","tags":["effect"]}',
        });

        const created = yield* post;
        expect(created.status).toBe(200);
        expect(yield* web(() => created.text())).toBe("");

        const duplicate = yield* post;
        expect(duplicate.status).toBe(409);
        expect(duplicate.headers.get("content-type")).toContain(
          "application/json",
        );
        expect(yield* web(() => duplicate.json())).toEqual({
          error: "NoteAlreadyExists",
        });

        const xrpc = yield* XrpcClient.Client;

        const result = yield* Effect.result(
          xrpc.procedure(createNote, { origin, input: note }),
        );

        expect(Result.isFailure(result) && result.failure).toMatchObject({
          _tag: "XrpcRemoteError",
          status: 409,
          reason: { _tag: "Declared", code: "NoteAlreadyExists" },
        });
      }),
    ),
  ));

it("rejects an explicit empty query array before dispatch while allowing empty JSON arrays", () =>
  Effect.runPromise(
    withNotes(({ sent }) =>
      Effect.gen(function* () {
        const xrpc = yield* XrpcClient.Client;

        const empty = yield* Effect.result(
          xrpc.query(listNotes, {
            origin,
            // @ts-expect-error -- Exercise the runtime guard for a call from JavaScript.
            params: { tags: [] },
          }),
        );

        expect(Result.isFailure(empty) && empty.failure).toMatchObject({
          _tag: "XrpcRequestError",
          reason: "params",
        });
        expect(sent).toHaveLength(0);
        expect(
          yield* xrpc.procedure(createNote, {
            origin,
            input: { ...note, tags: [] },
          }),
        ).toBeUndefined();
      }),
    ),
  ));

class ParamPrefix extends Context.Service<ParamPrefix, string>()(
  "test/ParamPrefix",
) {}

class InputPrefix extends Context.Service<InputPrefix, string>()(
  "test/InputPrefix",
) {}

class OutputPrefix extends Context.Service<OutputPrefix, string>()(
  "test/OutputPrefix",
) {}

const prefixed = <R>(service: Effect.Effect<string, never, R>) =>
  Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.transformEffect((value) =>
        Effect.map(service, (prefix) => prefix + value),
      ),
      encode: SchemaGetter.passthrough(),
    }),
  );

it("supplies parameter and input decoders and the output encoder from the routes Layer", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const output = Schema.String.pipe(
          Schema.decode({
            decode: SchemaGetter.passthrough(),
            encode: SchemaGetter.transformEffect((value) =>
              Effect.map(OutputPrefix, (prefix) => prefix + value),
            ),
          }),
        );

        const save = Xrpc.procedure("com.example.notes.save", {
          params: Schema.Struct({ id: prefixed(ParamPrefix) }),
          input: Xrpc.json(Schema.Struct({ text: prefixed(InputPrefix) })),
          output: Xrpc.json(output),
        });

        const group = XrpcServer.group("save", save);

        const checkRequest = Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const query = yield* HttpServerRequest.ParsedSearchParams;

          expect(request.method).toBe("POST");
          expect(query["id"]).toBe("1");
        });

        const handlers = XrpcServer.layer(group, (builder) =>
          builder.handle(save, ({ params, input }) => {
            expectTypeOf(params.id).toEqualTypeOf<string>();

            return Effect.as(checkRequest, params.id + input.text);
          }),
        );

        expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<
          ParamPrefix | InputPrefix | OutputPrefix | HttpRouter.HttpRouter
        >();

        const routes = handlers.pipe(
          Layer.provide([
            Layer.succeed(ParamPrefix, "note-"),
            Layer.succeed(InputPrefix, " says "),
            Layer.succeed(OutputPrefix, "saved "),
            HttpServer.layerServices,
          ]),
        );

        const app = yield* Effect.acquireRelease(
          Effect.sync(() => HttpRouter.toWebHandler(routes)),
          (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
        );

        const client = yield* XrpcClient.Client;

        const result = yield* client
          .procedure(save, {
            origin,
            params: { id: "1" },
            input: { text: "hello" },
          })
          .pipe(
            Effect.provideService(FetchHttpClient.Fetch, (url, init) =>
              app.handler(new Request(url, init)),
            ),
          );

        expect(result).toBe("saved note-1 says hello");
      }),
    ).pipe(withXrpcClient),
  ));

it("rejects URL parameter schemas that cannot be decoded when mounting a route", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const dynamic = Xrpc.query("com.example.notes.dynamic", {
        params: Schema.Record(Schema.String, Schema.String),
      });

      const nested = Xrpc.subscription("com.example.notes.nested", {
        params: Schema.Struct({ filter: Schema.Struct({ id: Schema.String }) }),
        message: { "#note": Note },
      });

      const query = XrpcServer.layer(
        XrpcServer.group("query", dynamic),
        (builder) => builder.handle(dynamic, () => Effect.void),
      );

      const subscription = XrpcServer.layer(
        XrpcServer.group("events", nested),
        (builder) => builder.handle(nested, () => Stream.empty),
      );

      const rejected = Effect.fnUntraced(function* (
        endpoint: typeof dynamic | typeof nested,
        routes: typeof query,
      ) {
        const exit = yield* Effect.exit(HttpRouter.toHttpEffect(routes));
        expect(
          Exit.isFailure(exit) &&
            Result.getOrUndefined(Cause.findDefect(exit.cause)),
        ).toMatchObject({
          _tag: "XrpcBindingError",
          message: `Expected flat XRPC URL parameters with fixed fields for ${endpoint.nsid}`,
        });
      });

      yield* rejected(dynamic, query);
      yield* rejected(nested, subscription);
    }).pipe(Effect.scoped),
  ));

it("reports an omitted errorStatus from untyped callers at layer construction", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const group = XrpcServer.group("create", createNote);

      const handlers = XrpcServer.layer(group, (builder) =>
        // @ts-expect-error -- JavaScript callers can omit the required status map.
        builder.handle(createNote, () => Effect.void, {}),
      );

      const exit = yield* Effect.exit(HttpRouter.toHttpEffect(handlers));
      expect(
        Exit.isFailure(exit) &&
          Result.getOrUndefined(Cause.findDefect(exit.cause)),
      ).toMatchObject({
        _tag: "XrpcBindingError",
        message:
          "Missing HTTP status for com.example.notes.createNote: NoteAlreadyExists",
      });
    }).pipe(Effect.scoped),
  ));

it.each([
  {
    reason: "the same descriptor appears twice",
    descriptors: [createNote, createNote],
    binding: createNote,
  },
  {
    reason: "different descriptors share the same NSID",
    descriptors: [createNote, { ...createNote }],
    binding: createNote,
  },
  {
    reason: "a handler uses a copy of the registered descriptor",
    descriptors: [createNote],
    binding: { ...createNote },
  },
])("rejects an invalid binding when $reason", ({ descriptors, binding }) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const group = XrpcServer.group("invalid", ...descriptors);

      const routes = XrpcServer.layer(group, (builder) =>
        builder.handle(binding, () => Effect.void, {
          errorStatus: { NoteAlreadyExists: 409 },
        }),
      );

      const exit = yield* Effect.exit(HttpRouter.toHttpEffect(routes));

      expect(
        Exit.isFailure(exit) &&
          Result.getOrUndefined(Cause.findDefect(exit.cause)),
      ).toMatchObject({
        _tag: "XrpcBindingError",
        message: `Invalid or duplicate XRPC binding: ${createNote.nsid}`,
      });
    }).pipe(Effect.scoped),
  ),
);

it("rejects duplicate NSIDs across groups on one router during layer construction", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const endpoint = Xrpc.procedure("com.example.notes.duplicate", {});

      const mount = (name: string) => {
        const group = XrpcServer.group(name, endpoint);

        return XrpcServer.layer(group, (builder) =>
          builder.handle(endpoint, () => Effect.void),
        );
      };

      const exit = yield* Effect.exit(
        HttpRouter.toHttpEffect(Layer.merge(mount("first"), mount("second"))),
      );

      expect(
        Exit.isFailure(exit) &&
          Result.getOrUndefined(Cause.findDefect(exit.cause)),
      ).toMatchObject({
        _tag: "XrpcBindingError",
        message: `Duplicate XRPC route: ${endpoint.nsid}`,
      });
    }).pipe(Effect.scoped),
  ));

// SDK policy for binding account checks to specific XRPC descriptors.
const read = Xrpc.query("com.example.notes.status", {
  output: Xrpc.json(Schema.Struct({ ready: Schema.Boolean })),
});

const save = Xrpc.procedure("com.example.notes.save", {});
const readStatus = () => Effect.succeed({ ready: true });
const checkAccount = () => Effect.asVoid(XrpcServer.CurrentAccount);

it("rejects account protection for a different descriptor with the same NSID", () => {
  const group = XrpcServer.group("notes", read);
  const copy = Xrpc.query(read.nsid, { output: read.output });
  expect(() => group.requireAccount(copy)).toThrow(
    expect.objectContaining({ name: "TypeError" }),
  );
});

it("keeps account requirements immutable and ignores duplicate attachments", () => {
  const base = XrpcServer.group("notes", read, save);
  const protect: XrpcServer.RequireAccount<typeof base> = base.requireAccount;
  const secured = protect(save).requireAccount(save);
  expect(base.protectedEndpoints).toEqual([]);
  expect(secured.protectedEndpoints).toEqual([save]);
});

it("preserves earlier protections when a generic helper protects a registered endpoint", () => {
  type ProtectedRead = XrpcServer.Group<
    string,
    readonly [typeof read, typeof save],
    typeof read
  >;

  const protectSave = <G extends ProtectedRead>(group: G) =>
    group.requireAccount(save);

  const base = XrpcServer.group("notes", read, save).requireAccount(read);
  const secured = protectSave(base);

  expectTypeOf(secured).toEqualTypeOf<
    XrpcServer.Group<"notes", typeof base.endpoints, typeof read | typeof save>
  >();
  expect(secured.protectedEndpoints).toEqual([read, save]);
});

it("rejects account requirements for subscriptions", () => {
  const events = Xrpc.subscription("com.example.notes.events", {
    message: { "#ready": Schema.Struct({ version: Schema.Int }) },
  });

  const group = XrpcServer.group("events", events);

  // @ts-expect-error -- JavaScript callers may try to protect subscriptions.
  expect(() => group.requireAccount(events)).toThrow(
    expect.objectContaining({ name: "TypeError" }),
  );
});

it("requires one concrete operation for account protection and handler registration", () => {
  const other = Xrpc.query("com.example.notes.other", {
    output: read.output,
  });

  const choose = (endpoint: typeof read | typeof other) => {
    const group = XrpcServer.group("dynamic", read, other);

    // @ts-expect-error -- One runtime choice cannot protect both routes.
    group.requireAccount(endpoint);

    return XrpcServer.layer(group, (builder) =>
      // @ts-expect-error -- A single binding cannot implement both routes.
      builder.handle(endpoint, readStatus),
    );
  };

  expectTypeOf(choose).toBeFunction();
});

const status = () => Effect.as(XrpcServer.CurrentAccount, { ready: true });

it("requires a concrete group protection policy when registering handlers", () => {
  const group = XrpcServer.group("both", read, save);
  const readOnly = group.requireAccount(read);
  const writeOnly = group.requireAccount(save);
  const both = readOnly.requireAccount(save);

  const handlers = XrpcServer.layer(both, (builder) =>
    builder.handle(read, status).handle(save, checkAccount),
  );

  expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<
    HttpRouter.HttpRouter | XrpcServer.AccountVerifier
  >();

  const invalid = (flag: boolean) => {
    const selected = flag ? readOnly : writeOnly;
    const optional = flag ? writeOnly : group;

    // @ts-expect-error -- Choosing a policy at runtime does not protect both endpoints.
    XrpcServer.layer<typeof selected, never>(selected, (builder) =>
      builder.handle(read, status).handle(save, checkAccount),
    );

    // @ts-expect-error -- A protected group must remain distinct from its public base.
    XrpcServer.layer<typeof optional, never>(optional, (builder) =>
      builder.handle(read, readStatus).handle(save, checkAccount),
    );

    const publicGroup: XrpcServer.Group<"both", typeof group.endpoints> = group;

    return XrpcServer.layer<typeof publicGroup, never>(publicGroup, (builder) =>
      // @ts-expect-error -- A group annotation cannot grant account access.
      builder.handle(read, readStatus).handle(save, checkAccount),
    );
  };

  expectTypeOf(invalid).toBeFunction();
});

// https://atproto.com/specs/oauth — request authentication and DPoP nonce challenges.
const write = Xrpc.procedure("com.example.notes.write", {
  input: Xrpc.json(Schema.Struct({ text: Schema.String })),
  output: Xrpc.json(
    Schema.Struct({ before: Schema.String, after: Schema.String }),
  ),
  errors: ["NoteAlreadyExists"],
});

const ProtectedNotes = XrpcServer.group(
  "protected-notes",
  read,
  write,
).requireAccount(write);

const PublicNotes = XrpcServer.group("public-notes", read);

const writePath = "/xrpc/com.example.notes.write";
const readPath = "/xrpc/com.example.notes.status";
const errorStatus = { NoteAlreadyExists: 409 };

const success = (did: string) => ({
  account: { did, scopes: ["atproto"] },
  nonce: did,
});

function verify(request: XrpcServer.AccountRequest) {
  const token = request.headers["authorization"];

  if (token === undefined) {
    return Effect.fail(
      new XrpcServer.AccountChallenge({
        reason: "MissingCredentials",
        nonce: "test-nonce",
      }),
    );
  }

  if (token !== "DPoP alice" && token !== "DPoP bob") {
    return Effect.fail(
      new XrpcServer.AccountChallenge({
        reason: "InvalidToken",
        nonce: "test-nonce",
      }),
    );
  }

  if (request.headers["dpop"] !== "fixture-proof") {
    return Effect.fail(
      new XrpcServer.AccountChallenge({
        reason: "NonceRequired",
        nonce: "test-nonce",
      }),
    );
  }

  return Effect.succeed(
    success(token === "DPoP alice" ? "did:plc:alice" : "did:plc:bob"),
  );
}

type WriteHandler = XrpcServer.Handler<typeof write, XrpcServer.CurrentAccount>;

const resolveAccount: WriteHandler = Effect.fnUntraced(function* ({ input }) {
  const account = yield* XrpcServer.CurrentAccount;

  if (input.text === "duplicate")
    return yield* Effect.fail(XrpcServer.error("NoteAlreadyExists"));

  return { before: account.did, after: account.did };
});

function accountRoutes(
  run: WriteHandler,
  verifyRequest: XrpcServer.AccountVerifier["Service"]["verify"],
) {
  const handlers = XrpcServer.layer(ProtectedNotes, (builder) =>
    builder.handle(read, readStatus).handle(write, run, { errorStatus }),
  );

  const auth = Layer.succeed(XrpcServer.AccountVerifier, {
    verify: verifyRequest,
  });

  return handlers.pipe(
    Layer.provide(auth),
    Layer.provide(HttpServer.layerServices),
  );
}

function withServer<A, E, R>(
  test: (
    send: (request: Request) => Effect.Effect<Response, WebFixtureError>,
  ) => Effect.Effect<A, E, R>,
  run = resolveAccount,
  verifyRequest: XrpcServer.AccountVerifier["Service"]["verify"] = verify,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(accountRoutes(run, verifyRequest)),
        ),
        (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
      );

      return yield* test((request) => web(() => app.handler(request)));
    }),
  );
}

function writeRequest(token: string, body: string, proof = "fixture-proof") {
  return new Request(origin + writePath, {
    method: "POST",
    headers: {
      authorization: token,
      dpop: proof,
      "content-type": "application/json",
    },
    body,
  });
}

it("requires the verifier only for groups with protected routes", () => {
  const publicRoutes = XrpcServer.layer(PublicNotes, (builder) =>
    builder.handle(read, readStatus),
  );

  expectTypeOf<
    Layer.Services<typeof publicRoutes>
  >().toEqualTypeOf<HttpRouter.HttpRouter>();

  const handlers = XrpcServer.layer(ProtectedNotes, (builder) =>
    builder
      .handle(read, readStatus)
      .handle(write, resolveAccount, { errorStatus }),
  );

  expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<
    HttpRouter.HttpRouter | XrpcServer.AccountVerifier
  >();

  const invalid = () =>
    XrpcServer.layer<typeof ProtectedNotes, never>(ProtectedNotes, (builder) =>
      // @ts-expect-error -- Protection on write cannot satisfy XrpcServer.CurrentAccount on read.
      builder
        .handle(read, () =>
          Effect.as(XrpcServer.CurrentAccount, { ready: true }),
        )
        .handle(write, resolveAccount, { errorStatus }),
    );

  expectTypeOf(invalid).toBeFunction();
});

it("reads each matched route from the request despite a conflicting outer context", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const path = Effect.map(
        HttpRouter.RouteContext,
        ({ route }) => route.path,
      );

      const plain = Xrpc.query("com.example.notes.publicPath", {
        output: Xrpc.json(Schema.String),
      });

      const scoped = Xrpc.query("com.example.notes.accountPath", {
        output: Xrpc.json(
          Schema.String.pipe(
            Schema.decode({
              decode: SchemaGetter.passthrough(),
              encode: SchemaGetter.transformEffect((value) =>
                Effect.map(OutputPrefix, (prefix) => prefix + value),
              ),
            }),
          ),
        ),
      });

      const accountPath = Effect.zipWith(
        XrpcServer.CurrentAccount,
        path,
        ({ did }, current) => did + current,
      );

      const routes = XrpcServer.layer(
        XrpcServer.group("paths", plain, scoped).requireAccount(scoped),
        (builder) =>
          builder.handle(plain, () => path).handle(scoped, () => accountPath),
      );

      expectTypeOf<Layer.Services<typeof routes>>().toEqualTypeOf<
        HttpRouter.HttpRouter | OutputPrefix | XrpcServer.AccountVerifier
      >();

      const mounted = routes.pipe(
        Layer.provide([
          HttpServer.layerServices,
          Layer.succeed(XrpcServer.AccountVerifier, { verify }),
          Layer.succeed(OutputPrefix, "owner:"),
          Layer.succeed(HttpRouter.RouteContext, {
            route: HttpRouter.route("GET", "/unexpected", Effect.die("unused")),
            params: {},
          }),
        ]),
      );

      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(mounted)),
        (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
      );

      const checkPath = Effect.fnUntraced(function* (
        endpoint: typeof plain | typeof scoped,
        prefix: string,
      ) {
        const target = `/xrpc/${endpoint.nsid}`;

        const response = yield* web(() =>
          app.handler(
            new Request(origin + target, {
              headers: { authorization: "DPoP alice", dpop: "fixture-proof" },
            }),
          ),
        );

        expect(response.status).toBe(200);
        expect(yield* web(() => response.json())).toBe(prefix + target);
      });

      yield* checkPath(plain, "");
      yield* checkPath(scoped, "owner:did:plc:alice");
    }).pipe(Effect.scoped),
  ));

it("rejects cached public bindings when a group requires authentication", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const secured = PublicNotes.requireAccount(read);

        type Build = Parameters<
          typeof XrpcServer.layer<typeof PublicNotes, never>
        >[1];

        let cached = Option.none<ReturnType<Build>>();

        const build: Build = (builder) => {
          if (Option.isSome(cached)) return cached.value;

          const binding = builder.handle(read, readStatus);

          cached = Option.some(binding);

          return binding;
        };

        yield* Effect.asVoid(
          HttpRouter.toHttpEffect(XrpcServer.layer(PublicNotes, build)),
        );

        const exit = yield* Effect.exit(
          HttpRouter.toHttpEffect(
            XrpcServer.layer(secured, build).pipe(
              Layer.provide(
                Layer.succeed(XrpcServer.AccountVerifier, { verify }),
              ),
            ),
          ),
        );

        expect(
          Exit.isFailure(exit) &&
            Result.getOrUndefined(Cause.findDefect(exit.cause)),
        ).toMatchObject({
          _tag: "XrpcBindingError",
          message: `Invalid account protection for ${read.nsid}`,
        });
      }),
    ),
  ));

it("requires account protection for response encoders and streamed bodies", () => {
  const owner = Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.transformEffect((value) =>
        Effect.as(XrpcServer.CurrentAccount, value),
      ),
    }),
  );

  const json = Xrpc.query("com.example.notes.owner", {
    output: Xrpc.json(owner),
  });

  const bytes = Xrpc.query("com.example.notes.export", {
    output: Xrpc.bytes("text/plain"),
  });

  const owners = XrpcServer.group("owner", json);
  const exports = XrpcServer.group("export", bytes);

  const invalid = () => {
    XrpcServer.layer<typeof owners, never>(owners, (builder) =>
      // @ts-expect-error -- Only the output encoder requires XrpcServer.CurrentAccount.
      builder.handle(json, () => Effect.succeed("notes")),
    );

    return XrpcServer.layer<typeof exports, never>(exports, (builder) =>
      // @ts-expect-error -- Only the stream source requires XrpcServer.CurrentAccount.
      builder.handle(bytes, () =>
        Effect.succeed({
          body: Stream.fromEffect(
            Effect.map(XrpcServer.CurrentAccount, ({ did }) =>
              new TextEncoder().encode(did),
            ),
          ),
        }),
      ),
    );
  };

  expectTypeOf(invalid).toBeFunction();
});

it("returns a nonce challenge before reading the body or entering the handler", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = writeRequest("DPoP alice", "malformed JSON", "stale");
      const handler = vi.fn(resolveAccount);
      const verifier = vi.fn(verify);
      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const response = yield* send(request);
            expect(response.status).toBe(401);
            expect(response.headers.get("www-authenticate")).toBe(
              'DPoP error="use_dpop_nonce"',
            );
            expect(response.headers.get("dpop-nonce")).toBe("test-nonce");
            expect(response.headers.get("cache-control")).toBe("no-store");
            expect(yield* responseJson(response)).toEqual({
              error: "use_dpop_nonce",
            });
            expect(request.bodyUsed).toBe(false);
            expect(handler).not.toHaveBeenCalled();
            expect(verifier).toHaveBeenCalledOnce();
            expect(verifier.mock.calls[0]?.[0]).toMatchObject({
              method: "POST",
              target: writePath,
              headers: {
                authorization: "DPoP alice",
                dpop: "stale",
              },
            });
          }),
        handler,
        verifier,
      );
    }),
  ));

it.each([
  [undefined, "AuthenticationRequired", "DPoP"],
  ["DPoP unknown", "invalid_token", 'DPoP error="invalid_token"'],
] as const)(
  "challenges credentials %s before reading the body",
  (authorization, error, challenge) =>
    Effect.runPromise(
      withServer((send) =>
        Effect.gen(function* () {
          const headers = new Headers({ "content-type": "application/json" });

          if (authorization !== undefined)
            headers.set("authorization", authorization);

          const request = new Request(origin + writePath, {
            method: "POST",
            headers,
            body: "malformed JSON",
          });

          const response = yield* send(request);
          expect(response.status).toBe(401);
          expect(response.headers.get("www-authenticate")).toBe(challenge);
          expect(response.headers.get("dpop-nonce")).toBe("test-nonce");
          expect(request.bodyUsed).toBe(false);
          expect(yield* responseJson(response)).toEqual({ error });
        }),
      ),
    ),
);

it("keeps overlapping requests' accounts and response nonces independent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const aliceEntered = yield* Latch.make();
      const releaseAlice = yield* Latch.make();

      const run = Effect.fnUntraced(function* () {
        const before = yield* XrpcServer.CurrentAccount;

        if (before.did === "did:plc:alice") {
          yield* aliceEntered.open;
          yield* releaseAlice.await;
        }

        const after = yield* XrpcServer.CurrentAccount;

        return { before: before.did, after: after.did };
      });

      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const alice = yield* Effect.forkChild(
              send(writeRequest("DPoP alice", '{"text":"hello"}')),
            );

            yield* aliceEntered.await.pipe(Effect.timeout("2 seconds"));

            const bob = yield* send(
              writeRequest("DPoP bob", '{"text":"hello"}'),
            );

            yield* releaseAlice.open;
            const a = yield* Fiber.join(alice);

            expect(a.status).toBe(200);
            expect(a.headers.get("dpop-nonce")).toBe("did:plc:alice");
            expect(yield* responseJson(a)).toEqual({
              before: "did:plc:alice",
              after: "did:plc:alice",
            });
            expect(bob.status).toBe(200);
            expect(bob.headers.get("dpop-nonce")).toBe("did:plc:bob");
            expect(yield* responseJson(bob)).toEqual({
              before: "did:plc:bob",
              after: "did:plc:bob",
            });
          }),
        run,
      );
    }),
  ));

it("preserves the nonce on declared and decoding errors and leaves public endpoints independent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const verifier = vi.fn(verify);
      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const publicResponse = yield* send(new Request(origin + readPath));

            expect(publicResponse.status).toBe(200);
            expect(publicResponse.headers.has("dpop-nonce")).toBe(false);
            expect(verifier).not.toHaveBeenCalled();

            const declared = yield* send(
              writeRequest("DPoP alice", '{"text":"duplicate"}'),
            );

            expect(declared.status).toBe(409);
            expect(declared.headers.get("dpop-nonce")).toBe("did:plc:alice");
            expect(declared.headers.has("www-authenticate")).toBe(false);
            expect(declared.headers.get("cache-control")).toBe("no-store");
            expect(yield* responseJson(declared)).toEqual({
              error: "NoteAlreadyExists",
            });

            const invalid = yield* send(writeRequest("DPoP alice", "{}"));
            expect(invalid.status).toBe(400);
            expect(invalid.headers.get("dpop-nonce")).toBe("did:plc:alice");
            expect(yield* responseJson(invalid)).toEqual({
              error: "InvalidRequest",
            });
          }),
        resolveAccount,
        verifier,
      );
    }),
  ));

it("fails closed when the verifier is unavailable and preserves a known nonce", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const handler = vi.fn(resolveAccount);
      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const request = writeRequest("DPoP alice", '{"text":"hello"}');
            const response = yield* send(request);
            expect(response.status).toBe(500);
            expect(response.headers.get("dpop-nonce")).toBe("test-nonce");
            expect(response.headers.has("www-authenticate")).toBe(false);
            expect(request.bodyUsed).toBe(false);
            expect(handler).not.toHaveBeenCalled();
            expect(yield* responseJson(response)).toEqual({
              error: "InternalServerError",
            });
          }),
        handler,
        () =>
          Effect.fail(
            new XrpcServer.AccountVerifierUnavailable({
              nonce: "test-nonce",
            }),
          ),
      );
    }),
  ));
