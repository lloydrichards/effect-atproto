/* oxlint-disable effecttsgo/prefer-effect-array, effecttsgo/prefer-effect-string -- The native Fetch example and its routing helpers use standard JavaScript. */
export type FetchRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const appView = "https://public.api.bsky.app";
export const postCollection = "app.bsky.feed.post";

function xrpc(host: string, method: string, params: Record<string, string>) {
  const url = new URL(`/xrpc/${method}`, host);
  url.search = new URLSearchParams(params).toString();
  return url;
}

export function handleUrl(handle: string) {
  return xrpc(appView, "com.atproto.identity.resolveHandle", { handle });
}

const hostname =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const reservedSuffix =
  /\.(alt|arpa|example|internal|invalid|local|localhost|onion|test)$/i;

export function isHandle(value: string) {
  return hostname.test(value) && !reservedSuffix.test(value);
}

export function didUrl(did: string) {
  if (/^did:plc:[a-z2-7]{24}$/.test(did)) {
    return new URL(`https://plc.directory/${did}`);
  }
  const host = did.slice("did:web:".length);
  if (did.startsWith("did:web:") && isHandle(host)) {
    return new URL(`https://${host}/.well-known/did.json`);
  }
  throw new Error(
    "Expected a did:plc identifier or a hostname-level did:web identifier.",
  );
}

export type DidDocument = {
  id: string;
  alsoKnownAs: ReadonlyArray<string>;
  service: ReadonlyArray<{
    id: string;
    type?: unknown;
    serviceEndpoint?: unknown;
  }>;
};

export function pdsFromDocument(did: string, handle: string, doc: DidDocument) {
  if (doc.id !== did) throw new Error("The DID document has a different id.");
  const claimed = doc.alsoKnownAs.find(
    (alias) => alias.startsWith("at://") && hostname.test(alias.slice(5)),
  );
  if (claimed?.toLowerCase() !== `at://${handle}`) {
    throw new Error("The DID document does not claim the requested handle.");
  }

  const service = doc.service.find(
    ({ id, type }) =>
      (id === "#atproto_pds" || id === `${did}#atproto_pds`) &&
      type === "AtprotoPersonalDataServer",
  );
  const endpoint = service?.serviceEndpoint;
  if (
    typeof endpoint !== "string" ||
    !/^https:\/\/[^/?#\\@\s]+\/?$/i.test(endpoint)
  ) {
    throw new Error(
      "The DID document needs a PDS service with an HTTPS origin.",
    );
  }
  return new URL(endpoint).origin;
}

export function listUrl(pds: string, did: string) {
  return xrpc(pds, "com.atproto.repo.listRecords", {
    repo: did,
    collection: postCollection,
    limit: "1",
  });
}

export function recordUri(did: string, rkey: string) {
  return `at://${did}/${postCollection}/${rkey}`;
}

export function recordKey(did: string, uri: string | undefined) {
  if (!uri) throw new Error("This repository returned no public post records.");
  const prefix = recordUri(did, "");
  const key = uri.slice(prefix.length);
  if (
    !uri.startsWith(prefix) ||
    !/^[A-Za-z0-9._~:-]{1,512}$/.test(key) ||
    key === "." ||
    key === ".."
  ) {
    throw new Error(
      "The listed AT URI does not identify a post in this repository.",
    );
  }
  return key;
}

export function recordUrl(pds: string, did: string, rkey: string) {
  return xrpc(pds, "com.atproto.repo.getRecord", {
    repo: did,
    collection: postCollection,
    rkey,
  });
}

export function requireRecordUri(uri: string, did: string, rkey: string) {
  if (uri !== recordUri(did, rkey)) {
    throw new Error("The PDS returned a different AT URI than requested.");
  }
}
