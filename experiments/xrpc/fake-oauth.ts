import {
  Cause,
  Data,
  Effect,
  Exit,
  Option,
  Ref,
  Result,
  Schema,
  type Scope,
  Semaphore,
} from "effect";
import { HttpClient, HttpClientError, HttpClientRequest } from "effect/http";

const tokenPair = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
});
export type TokenPair = typeof tokenPair.Type;

// Synthetic challenge and attestation used only by the fixture server.
export const expiredChallenge = 'DPoP error="invalid_token"';
export const nonceChallenge = 'DPoP error="use_dpop_nonce"';
export const rejectedBeforeHandler = "x-fixture-rejected-before-handler";
export const proofHeader = "x-fixture-proof";
export const proofNonceHeader = "x-fixture-proof-nonce";

export class RouteMismatch extends Data.TaggedError("RouteMismatch")<{}> {}
export class AccessRejected extends Data.TaggedError("AccessRejected")<{
  beforeHandler: boolean;
}> {}
export class RefreshRejected extends Data.TaggedError("RefreshRejected")<{
  status: number;
}> {}
export class NonceRequired extends Data.TaggedError("NonceRequired")<{
  beforeHandler: boolean;
}> {}
export class MissingNonce extends Data.TaggedError("MissingNonce")<{
  origin: string;
}> {}
export class TokenSaveFailed extends Data.TaggedError("TokenSaveFailed")<{}> {}
export class SessionBlocked extends Data.TaggedError("SessionBlocked")<{
  reason: "refresh-unconfirmed" | "refresh-rejected" | "save-failed";
}> {}

type AttemptError =
  | HttpClientError.HttpClientError
  | RouteMismatch
  | AccessRejected
  | NonceRequired
  | MissingNonce;
export type AttemptClient = HttpClient.HttpClient.With<
  AttemptError,
  Scope.Scope
>;

type Attempt<A, E> = (
  client: AttemptClient,
  baseUrl: string,
) => Effect.Effect<A, E, Scope.Scope>;
export type Replay = "read" | "auth-rejection" | "never";

const nonceError = Schema.Struct({ error: Schema.Literal("use_dpop_nonce") });

function canReplay(policy: Replay, beforeHandler: boolean) {
  return policy === "read" || (policy === "auth-rejection" && beforeHandler);
}

export const fakeOAuth = Effect.fnUntraced(function* (
  http: HttpClient.HttpClient,
  config: {
    pds: string;
    tokenEndpoint: string;
    initial: TokenPair;
    saveRotated?:
      | ((next: TokenPair) => Effect.Effect<void, TokenSaveFailed>)
      | undefined;
  },
) {
  const session = yield* Ref.make<TokenPair | SessionBlocked>(config.initial);
  const nonces = yield* Ref.make<ReadonlyMap<string, string>>(new Map());
  const proofSequence = yield* Ref.make(0);
  const refreshLock = yield* Semaphore.make(1);
  const scoped = HttpClient.withScope(http);
  const tokenEndpoint = new URL(config.tokenEndpoint);

  const credentials = Effect.gen(function* () {
    const current = yield* Ref.get(session);
    if (current instanceof SessionBlocked) return yield* current;
    return current;
  });

  const sendProof = Effect.fnUntraced(function* (
    request: HttpClientRequest.HttpClientRequest,
    target: URL,
  ) {
    const sequence = yield* Ref.updateAndGet(proofSequence, (n) => n + 1);
    const nonce = (yield* Ref.get(nonces)).get(target.origin);
    const marked = HttpClientRequest.setHeader(
      request,
      proofHeader,
      `${sequence} ${request.method} ${target.origin}${target.pathname}`,
    );
    const response = yield* scoped.execute(
      nonce === undefined
        ? marked
        : HttpClientRequest.setHeader(marked, proofNonceHeader, nonce),
    );
    const nextNonce = response.headers["dpop-nonce"];
    if (!nextNonce) return yield* new MissingNonce({ origin: target.origin });
    yield* Ref.update(nonces, (byOrigin) =>
      new Map(byOrigin).set(target.origin, nextNonce),
    );
    return response;
  });

  const exchange = Effect.fnUntraced(function* (current: TokenPair) {
    const request = HttpClientRequest.post(tokenEndpoint).pipe(
      HttpClientRequest.bodyUrlParams({
        grant_type: "refresh_token",
        refresh_token: current.refresh_token,
      }),
    );
    const response = yield* sendProof(request, tokenEndpoint);
    if (response.status === 200) {
      return yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(tokenPair)),
      );
    }
    if (response.status === 400) {
      const body = yield* Effect.option(response.json);
      if (Option.isSome(body) && Schema.is(nonceError)(body.value)) {
        return yield* new NonceRequired({ beforeHandler: true });
      }
    }
    return yield* new RefreshRejected({ status: response.status });
  }, Effect.scoped);

  const exchangeWithNonce = (current: TokenPair) =>
    exchange(current).pipe(
      Effect.catchTag("NonceRequired", () => exchange(current)),
    );

  const save = (next: TokenPair) =>
    (config.saveRotated?.(next) ?? Effect.void).pipe(
      Effect.onError(() =>
        Ref.set(session, new SessionBlocked({ reason: "save-failed" })),
      ),
    );

  const refresh = Effect.fnUntraced(function* (rejected: TokenPair) {
    const current = yield* credentials;
    if (current !== rejected) return current;

    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const rotated = yield* Effect.exit(restore(exchangeWithNonce(current)));
        if (Exit.isFailure(rotated)) {
          const issue = Cause.findErrorOption(rotated.cause);
          const reason =
            Option.isSome(issue) &&
            (issue.value instanceof RefreshRejected ||
              issue.value instanceof NonceRequired)
              ? "refresh-rejected"
              : "refresh-unconfirmed";
          yield* Ref.set(session, new SessionBlocked({ reason }));
          return yield* Effect.failCause(rotated.cause);
        }

        // Once the new pair is known, commit it before publishing it to waiters.
        const next = rotated.value;
        yield* save(next);
        yield* Ref.set(session, next);
        return next;
      }),
    );
  }, Semaphore.withPermit(refreshLock));

  const routed = (current?: TokenPair, proxy?: string): AttemptClient =>
    HttpClient.makeWith<never, never, AttemptError, Scope.Scope>(
      Effect.flatMap(
        Effect.fnUntraced(function* (
          request: HttpClientRequest.HttpClientRequest,
        ) {
          if (current === undefined) return yield* scoped.execute(request);
          const target = HttpClientRequest.toUrl(request);
          if (Option.isNone(target) || target.value.origin !== config.pds) {
            return yield* new RouteMismatch();
          }
          const authorized = HttpClientRequest.setHeader(
            request,
            "authorization",
            `DPoP ${current.access_token}`,
          );
          const stamped =
            proxy === undefined
              ? authorized
              : HttpClientRequest.setHeader(authorized, "atproto-proxy", proxy);
          const response = yield* sendProof(stamped, target.value);
          if (response.status === 401) {
            const challenge = response.headers["www-authenticate"];
            const beforeHandler =
              response.headers[rejectedBeforeHandler] === "1";
            if (challenge === nonceChallenge)
              return yield* new NonceRequired({ beforeHandler });
            if (challenge === expiredChallenge)
              return yield* new AccessRejected({ beforeHandler });
          }
          return response;
        }),
      ),
      Effect.succeed,
    );

  const run = Effect.fnUntraced(function* <A, E>(
    policy: Replay,
    attempt: Attempt<A, E>,
    proxy?: string,
  ) {
    const start = yield* credentials;
    const once = (pair: TokenPair) =>
      Effect.scoped(
        Effect.suspend(() => attempt(routed(pair, proxy), config.pds)),
      );
    let usedNonceRetry = false;
    const send = (pair: TokenPair) =>
      once(pair).pipe(
        Effect.catch((error) => {
          if (
            error instanceof NonceRequired &&
            !usedNonceRetry &&
            canReplay(policy, error.beforeHandler)
          ) {
            usedNonceRetry = true;
            return once(pair);
          }
          return Effect.fail(error);
        }),
      );
    const first = yield* Effect.result(send(start));
    if (Result.isSuccess(first)) return first.success;

    const error = first.failure;
    if (
      error instanceof AccessRejected &&
      canReplay(policy, error.beforeHandler)
    ) {
      return yield* send(yield* refresh(start));
    }
    if (
      policy === "read" &&
      HttpClientError.isHttpClientError(error) &&
      error.reason._tag === "TransportError"
    ) {
      return yield* send(yield* credentials);
    }
    return yield* Effect.fail(error);
  });

  return {
    public: <A, E>(origin: string, attempt: Attempt<A, E>) =>
      Effect.scoped(attempt(routed(), origin)),
    run,
  };
});
