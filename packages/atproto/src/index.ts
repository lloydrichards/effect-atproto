export const greet = (name: string) => `Hello, ${name}!`;

export * as Xrpc from "./Xrpc.js";

export * as XrpcBody from "./XrpcBody.js";

export * as XrpcGroup from "./XrpcGroup.js";

export * as XrpcServer from "./XrpcServer.js";

export {
  XrpcClient,
  XrpcRemoteError,
  XrpcRequestError,
  XrpcResponseError,
  XrpcSubscriptionError,
  XrpcTransportError,
  type XrpcError,
} from "./XrpcClient.js";

export {
  AccountChallenge,
  AccountVerifier,
  AccountVerifierUnavailable,
  CurrentAccount,
  RequireAccount,
  type AccountRequest,
  type VerifiedAccount,
  type VerifiedAccountRequest,
} from "./RequireAccount.js";
