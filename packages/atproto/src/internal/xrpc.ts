import { String as Text } from "effect";

/** @internal */
export const jsonMediaType = "application/json";

const nsidPattern =
  /^(?=.{1,253}\.[A-Za-z][A-Za-z0-9]{0,62}$)[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+\.[A-Za-z][A-Za-z0-9]{0,62}$/;

/** @internal */
export const isNsid = (nsid: string) => nsidPattern.exec(nsid)?.[0] === nsid;

/** @internal */
export const path = (nsid: string): `/xrpc/${string}` => `/xrpc/${nsid}`;

/** @internal */
export const responseMediaType = (contentType: string | undefined) =>
  contentType === undefined
    ? undefined
    : Text.toLowerCase(Text.trim(Text.split(contentType, ";")[0]));
