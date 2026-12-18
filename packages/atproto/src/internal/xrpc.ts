import { Schema, String as Text } from "effect";
import { Nsid } from "../Syntax.js";

/** @internal */
export const jsonMediaType = "application/json";

/** @internal */
export const isNsid = Schema.is(Nsid);

/** @internal */
export const path = (nsid: string): `/xrpc/${string}` => `/xrpc/${nsid}`;

/** @internal */
export const responseMediaType = (contentType: string | undefined) =>
  contentType === undefined
    ? undefined
    : Text.toLowerCase(Text.trim(Text.split(contentType, ";")[0]));
