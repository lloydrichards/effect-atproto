/**
 * Describes repository synchronization requests and event streams.
 */
import { endpoints } from "./RepoLexicons.js";

/**
 * Download a repository as a CAR byte stream. Supply the account DID and
 * omit `since` for a full snapshot. Consume the body within its Effect scope.
 */
export const getRepo = endpoints["com.atproto.sync.getRepo"];

/**
 * Follow a PDS or Relay's public repository event stream. Omit `cursor` to
 * follow new events, or pass a saved sequence to request replay. Messages
 * carry a `_tag` for commit, sync, identity, account, or info events.
 */
export const subscribeRepos = endpoints["com.atproto.sync.subscribeRepos"];
