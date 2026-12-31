---
okf_version: "0.3"
---

# Effect AT Protocol decisions and research

Start with [SDK responsibilities and interoperability](sdks/effect-coverage.md) to find which layer owns a change and which upstream implementations informed the decision.

## Requests and authorization

- [Account identity](protocol/identity.md) explains what to verify when handles, hosts or signing keys change.
- [OAuth grant ownership](effect/oauth-client-api-design.md) separates local access, credential rotation and issuer revocation.
- [XRPC contracts](effect/xrpc-api-design.md) covers shared descriptors, request encoding, scoped bodies and authorization.

## Records and replication

- [Lexicon validation](protocol/lexicon-and-data-model.md) distinguishes future extensions from malformed known values.
- [Repository integrity](protocol/repositories.md) explains why a signed head can accompany an incomplete export and why a write must commit its event.
- [Verified synchronization](protocol/synchronization.md) explains why the Relay and AppView use different replay rules.
