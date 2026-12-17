import type { Schema } from "effect";
import {
  didUrl,
  handleUrl,
  listUrl,
  postCollection,
  recordUri,
  recordUrl,
} from "./route.js";

export const savedHandle = "bsky.app";
const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const pds = "https://puffball.us-east.host.bsky.network";
const rkey = "3n4sxk6gikc2n";
const uri = recordUri(did, rkey);
const cid = "bafyreiaobpkl3zbhtmw3s4jjju25hsfn6rnmvgbmkv5guvp2tro2bvz36q";

export const savedPost = {
  uri,
  cid,
  value: {
    $type: postCollection,
    text: "congratulations, you made the entire bluesky staff cry",
    createdAt: "2026-12-16T21:58:33.494Z",
  },
};

const replies = new Map<string, Schema.Json>([
  [handleUrl(savedHandle).href, { did }],
  [
    didUrl(did).href,
    {
      id: did,
      alsoKnownAs: [`at://${savedHandle}`],
      service: [
        {
          id: "#atproto_pds",
          type: "AtprotoPersonalDataServer",
          serviceEndpoint: pds,
        },
      ],
    },
  ],
  [listUrl(pds, did).href, { records: [savedPost] }],
  [recordUrl(pds, did, rkey).href, savedPost],
]);

export function savedResponse(url: URL) {
  const body = replies.get(url.href);
  return body === undefined
    ? Response.json(
        { error: "No saved response for this request" },
        { status: 404 },
      )
    : Response.json(body);
}
