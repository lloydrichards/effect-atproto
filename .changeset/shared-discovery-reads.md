---
"effect-atproto": minor
---

Use `Identity.resolveHandle` to query an XRPC provider for a DID and `Repo.describeRepo` to read the repository's collections, DID document and handle status. Use `Identity.Resolver` to verify the handle binding independently.

The SDK is in beta. Replace `Identity.Did` and `Identity.Handle` with `Syntax.Did` and `Syntax.Handle` for both schemas and types.
