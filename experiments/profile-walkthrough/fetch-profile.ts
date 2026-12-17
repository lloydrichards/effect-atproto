export type FetchRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export function profileUrl(actor: string) {
  const url = new URL(
    "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile",
  );
  url.searchParams.set("actor", actor);
  return url;
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- Native Fetch uses ordinary exceptions in this lesson.
export class ProfileStatusError extends Error {
  constructor(readonly status: number) {
    super(`Bluesky returned HTTP ${status}.`);
  }
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- Native Fetch uses ordinary exceptions in this lesson.
export class ProfileShapeError extends Error {}

// oxlint-disable-next-line effecttsgo/async-function -- This example teaches native fetch and await.
export async function readFetchProfile(
  actor: string,
  request: FetchRequest = fetch,
) {
  const response = await request(profileUrl(actor), {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new ProfileStatusError(response.status);
  }

  const json: unknown = await response.json();
  if (
    typeof json !== "object" ||
    json === null ||
    !("did" in json) ||
    typeof json.did !== "string" ||
    !("handle" in json) ||
    typeof json.handle !== "string" ||
    ("displayName" in json && typeof json.displayName !== "string")
  ) {
    throw new ProfileShapeError(
      "Expected a DID and handle, plus a display name if present.",
    );
  }

  const displayName =
    "displayName" in json && typeof json.displayName === "string"
      ? json.displayName
      : undefined;
  return {
    did: json.did,
    handle: json.handle,
    ...(displayName === undefined ? {} : { displayName }),
  };
}
