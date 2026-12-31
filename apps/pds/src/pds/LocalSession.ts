/**
 * Supplies pre-provisioned accounts to the loopback-only PDS demo.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Node crypto supplies the fixed-length constant-time comparison for local session tokens.
import { timingSafeEqual } from "node:crypto";
import { XrpcServer } from "@effect-atproto/core";
import { Array as Arr, Effect, Layer, Redacted } from "effect";
import { PostWriteScope } from "./Contract.js";

const encode = new TextEncoder();
const nonce = "local-pds-session";

/** Each test credential must identify exactly one account on this host. */
export const localSession = (
  accounts: Arr.NonEmptyReadonlyArray<{
    readonly did: string;
    readonly token: Redacted.Redacted;
  }>,
) => {
  const grants = Arr.map(accounts, ({ did, token }) => ({
    did,
    expected: encode.encode(`Bearer ${Redacted.value(token)}`),
  }));

  const verify = Effect.fnUntraced(function* ({
    headers,
  }: XrpcServer.AccountRequest) {
    const authorization = headers["authorization"];

    if (authorization === undefined)
      return yield* new XrpcServer.AccountChallenge({
        reason: "MissingCredentials",
        nonce,
      });
    const supplied = encode.encode(authorization);

    const matches = Arr.filter(
      grants,
      ({ expected }) =>
        supplied.length === expected.length &&
        timingSafeEqual(expected, supplied),
    );

    const [grant] = matches;

    if (!grant || matches.length !== 1)
      return yield* new XrpcServer.AccountChallenge({
        reason: "InvalidToken",
        nonce,
      });

    return {
      account: { did: grant.did, scopes: [PostWriteScope] },
      nonce,
    };
  });

  return Layer.succeed(XrpcServer.AccountVerifier, { verify });
};
