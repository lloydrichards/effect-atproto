---
"effect-atproto": minor
---

**OAuth sessions.** `XrpcClient.fromOAuthSession(session)` checks the account DID and `atproto` scope, then returns an account with a client bound to the session’s PDS. Your OAuth library handles sign-in and refresh.

`XrpcClient.OAuthSendError` hides the underlying transport error. Custom `SessionClient<E>` adapters retain the typed cause in `reason.cause` for `Send` failures.
