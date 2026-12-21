---
"effect-atproto": patch
---

Replace the two mandatory AT Protocol packages with local Effect Schema codecs for CBOR values and CID links. Effect is the only required peer and the default install has no direct runtime dependencies. Signed repositories still require the optional `@atproto/repo` peer.

XRPC clients preserve result types and required services when choosing between endpoints. Choose between complete descriptors when parameter schemas, body types or subscription messages vary. Uploads and subscriptions now own their stream scopes. Register handlers for one concrete group at a time. The server rejects cached bindings with a different account protection policy.
