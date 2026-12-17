/* oxlint-disable effecttsgo/prefer-effect-array -- The native Fetch example and its routing helpers use standard JavaScript. */
import {
  type DidDocument,
  type FetchRequest,
  didUrl,
  handleUrl,
  listUrl,
  pdsFromDocument,
  postCollection,
  recordKey,
  recordUrl,
  requireRecordUri,
} from "./route.js";

function isArray(value: unknown): value is ReadonlyArray<unknown> {
  return Array.isArray(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !isArray(value);
}

function isService(entry: unknown): entry is DidDocument["service"][number] {
  return isObject(entry) && typeof entry["id"] === "string";
}

function readDocument(json: unknown): DidDocument {
  if (!isObject(json)) throw new Error("Expected a DID document.");
  const { id, alsoKnownAs, service } = json;
  if (
    typeof id !== "string" ||
    !isArray(alsoKnownAs) ||
    !alsoKnownAs.every((alias) => typeof alias === "string") ||
    !isArray(service) ||
    !service.every(isService)
  ) {
    throw new Error(
      "Expected a DID document with an id, aliases, and services.",
    );
  }
  return { id, alsoKnownAs, service };
}

function isRecordPointer(entry: unknown): entry is { uri: string } {
  return isObject(entry) && typeof entry["uri"] === "string";
}

// oxlint-disable-next-line effecttsgo/async-function -- This walkthrough compares native fetch and await with Effect.
async function getJson(url: URL, request: FetchRequest): Promise<unknown> {
  const response = await request(url, {
    headers: { accept: "application/json" },
  });
  if (!response.ok)
    throw new Error(`The server returned HTTP ${response.status}.`);
  return response.json();
}

// oxlint-disable-next-line effecttsgo/async-function -- This walkthrough compares native fetch and await with Effect.
export async function readFetchPost(
  handle: string,
  request: FetchRequest = fetch,
) {
  const identity = await getJson(handleUrl(handle), request);
  if (!isObject(identity) || typeof identity["did"] !== "string") {
    throw new Error("Expected a DID from handle resolution.");
  }
  const { did } = identity;

  const document = readDocument(await getJson(didUrl(did), request));
  const pds = pdsFromDocument(did, handle, document);

  const list = await getJson(listUrl(pds, did), request);
  if (
    !isObject(list) ||
    !isArray(list["records"]) ||
    !list["records"].every(isRecordPointer)
  ) {
    throw new Error("Expected a list of repository records with AT URIs.");
  }
  const rkey = recordKey(did, list["records"][0]?.uri);

  const record = await getJson(recordUrl(pds, did, rkey), request);
  if (!isObject(record)) throw new Error("Expected a repository record.");
  const { uri, cid, value } = record;
  if (
    typeof uri !== "string" ||
    (cid !== undefined && typeof cid !== "string") ||
    !isObject(value) ||
    value["$type"] !== postCollection ||
    typeof value["text"] !== "string" ||
    typeof value["createdAt"] !== "string"
  ) {
    throw new Error(
      "Expected a Bluesky post record with text and a creation time.",
    );
  }
  requireRecordUri(uri, did, rkey);
  const post = {
    uri,
    ...(cid === undefined ? {} : { cid }),
    value: {
      $type: postCollection,
      text: value["text"],
      createdAt: value["createdAt"],
    },
  };
  return { handle, did, pds, rkey, post };
}
