# @repo/domain

Shared contracts for the demo PDS, Relay, AppView and browser client.

`@repo/domain/RepoStream` adapts the generated `Sync.getRepo` and `Sync.subscribeRepos` descriptors for the demo's full CAR export, repository commits, account status, signed head confirmations, and unsequenced informational messages.

`@repo/domain/Post` defines the text-only record and the demo repository descriptors `createRecord`, `putRecord`, `deleteRecord`, `getRecord`, and `listRecords`. The AppView projects `FeedPost.record` with extra fields intact. The PDS validates only the declared `TextPost` fields on writes. `@repo/domain/Timeline` defines the public AppView query and its response.

Run `bun run type-check` from this directory to check TypeScript.
