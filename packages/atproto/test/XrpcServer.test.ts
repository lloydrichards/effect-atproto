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
  Exit,
  Effect,
  Layer,
  Logger,
  References,
  Predicate,
  Ref,
  Result,
  Schema,
  SchemaGetter,
} from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
} from "effect/http";
import { expect, expectTypeOf, it } from "vitest";
import {
  Xrpc,
  XrpcBody,
  XrpcClient,
  XrpcGroup,
  XrpcServer,
  type XrpcError,
} from "../src/index.js";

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
  output: XrpcBody.json(Schema.Struct({ notes: Schema.Array(Note) })),
});

const createNote = Xrpc.procedure("com.example.notes.createNote", {
  input: XrpcBody.json(Note),
  errors: ["NoteAlreadyExists"],
});

const Notes = XrpcGroup.make("notes", listNotes, createNote);

class NotesStore extends Context.Service<
  NotesStore,
  Ref.Ref<ReadonlyArray<Note>>
>()("test/NotesStore") {}

const origin = "https://notes.test";
const listPath = "/xrpc/com.example.notes.listNotes";
const createPath = "/xrpc/com.example.notes.createNote";
const note = { id: "note-1", text: "Hello", tags: ["effect"] };

const readNotes = Effect.fnUntraced(function* (
  params: typeof ListParams.Type,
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

const notesHandlers = (queries: Array<typeof ListParams.Type>) =>
  XrpcServer.handlers(Notes, (builder) =>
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

      const routes = XrpcServer.layer(Notes).pipe(
        Layer.provide(notesHandlers(queries)),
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
        const xrpc = yield* XrpcClient;
        const create = xrpc.procedure(createNote, { origin, input: note });
        expectTypeOf(create).toEqualTypeOf<
          Effect.Effect<void, XrpcError<"NoteAlreadyExists">>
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
        const group = XrpcGroup.make("broken", listNotes);

        const handlers = XrpcServer.handlers(group, (builder) =>
          builder.handle(listNotes, () => Effect.die("private failure")),
        );

        const app = yield* HttpRouter.toHttpEffect(
          XrpcServer.layer(group).pipe(Layer.provide(handlers)),
        );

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

        const xrpc = yield* XrpcClient;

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
        const xrpc = yield* XrpcClient;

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

it("supplies parameter and input decoders and the output encoder from the handler Layer", () =>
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
          input: XrpcBody.json(Schema.Struct({ text: prefixed(InputPrefix) })),
          output: XrpcBody.json(output),
        });

        const group = XrpcGroup.make("save", save);

        const handlers = XrpcServer.handlers(group, (builder) =>
          builder.handle(save, ({ params, input }) => {
            expectTypeOf(params.id).toEqualTypeOf<string>();

            return Effect.succeed(params.id + input.text);
          }),
        );

        expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<
          ParamPrefix | InputPrefix | OutputPrefix
        >();

        const routes = XrpcServer.layer(group).pipe(
          Layer.provide(handlers),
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

        const client = yield* XrpcClient;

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

it("reports an omitted errorStatus from untyped callers at layer construction", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const group = XrpcGroup.make("create", createNote);

      const handlers = XrpcServer.handlers(group, (builder) =>
        // @ts-expect-error -- JavaScript callers can omit the required status map.
        builder.handle(createNote, () => Effect.void, {}),
      );

      const exit = yield* Effect.exit(Layer.build(handlers));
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

it("rejects duplicate NSIDs across groups on one router during layer construction", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const endpoint = Xrpc.procedure("com.example.notes.duplicate", {});

      const mount = (name: string) => {
        const group = XrpcGroup.make(name, endpoint);

        const handlers = XrpcServer.handlers(group, (builder) =>
          builder.handle(endpoint, () => Effect.void),
        );

        return XrpcServer.layer(group).pipe(Layer.provide(handlers));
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
