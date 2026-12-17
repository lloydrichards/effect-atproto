# AT Protocol specifications

Read [AT Protocol for frontend engineers](../getting-started.md) for an explanation of how these parts work together.

## Accounts and services

- [Network services](network-services.md) explains the roles of a PDS, Relay, AppView, feed generator, and labeler.
- [Identity](identity.md) resolves account identifiers to a verified handle, current data server, and signing key.
- [Accounts and PDS migration](accounts-and-migration.md) covers moving an account, hosting status, and deletion.
- [OAuth](oauth.md) covers discovery, user permissions, DPoP, and client sessions.

## Records, requests, and updates

- [Lexicon and the data model](lexicon-and-data-model.md) covers schema references, validation, compatibility, and wire representations.
- [XRPC](xrpc.md) covers HTTP request encoding, repository writes, server routing, and error handling.
- [Repositories](repositories.md) covers record addressing, signed commits, Merkle search trees, CAR exports, and blobs.
- [Synchronization](synchronization.md) covers WebSocket framing, cursor recovery, repository verification, and Jetstream.
- [Spaces](spaces.md) covers data with separate access rules and its own method for synchronizing changes.
