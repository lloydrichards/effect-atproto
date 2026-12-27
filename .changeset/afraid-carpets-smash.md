---
"@effect-atproto/core": minor
---

Bind an existing OAuth session to its verified PDS with `XrpcClient.fromOAuthSession`. The resulting `XrpcClient.OAuthAccount` contains the DID, origin, scope and bound client. OAuth send failures expose a sanitized `OAuthSendError`.

For a custom `SessionClient<E>`, use `Effect.catchReason("XrpcSessionTransportError", "Send", ...)` to handle the adapter error of type `E` in `reason.cause`.
