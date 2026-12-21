/**
 * Discover hosted repositories, inspect their current heads, download
 * blobs and snapshots, and follow repository events.
 */
import { endpoints } from "./RepoLexicons.js";

/**
 * Download a public blob from a PDS by account DID and blob CID. Inspect
 * `contentType` and the optional `contentLength` before consuming `body`
 * once within the caller's scope. The stream does not verify the CID.
 */
export const getBlob = endpoints["com.atproto.sync.getBlob"];

/**
 * Query a repository by DID for the current commit CID and revision.
 * A host can reject this read for an inactive repository. Use
 * {@link getRepoStatus} to check its hosting status.
 */
export const getLatestCommit = endpoints["com.atproto.sync.getLatestCommit"];

/**
 * Download a repository as a CAR byte stream. Supply the account DID and
 * omit `since` for a full snapshot. Consume the body within its Effect scope.
 */
export const getRepo = endpoints["com.atproto.sync.getRepo"];

/**
 * Ask a PDS or Relay whether it hosts an active repository for a DID.
 * The host may omit the current revision or the reason for inactivity.
 */
export const getRepoStatus = endpoints["com.atproto.sync.getRepoStatus"];

/**
 * Read one page of repository heads from a PDS or Relay. The default limit
 * is 500 and the allowed range is 1 to 1000. Pass the returned `cursor`
 * unchanged to request another page from the same host. Use a limit of at
 * least 2 on Bluesky's Relay, which omits the cursor on single-item pages.
 */
export const listRepos = endpoints["com.atproto.sync.listRepos"];

/**
 * Follow a PDS or Relay's public repository event stream. Omit `cursor` to
 * follow new events, or pass a saved sequence to request replay. Messages
 * carry a `_tag` for commit, sync, identity, account, or info events.
 */
export const subscribeRepos = endpoints["com.atproto.sync.subscribeRepos"];
