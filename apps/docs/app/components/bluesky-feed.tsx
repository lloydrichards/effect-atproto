import { Button } from "~/components/atoms/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/atoms/card";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react/Hooks";
import {
  Array as Arr,
  Cause,
  Duration,
  type Effect,
  Option,
  Predicate,
} from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import type { RefCallback } from "react";
import { Braces, ChevronRight, RefreshCw } from "lucide-react";
import {
  clientLayer,
  getAuthorFeed,
  origin,
  params,
  readFeed,
} from "../examples/feed";
import "./bluesky-feed.css";

type Feed = Effect.Success<typeof readFeed>;

const samples: Feed = [
  {
    post: {
      uri: "at://did:web:birds.example/app.bsky.feed.post/3ki5l7q2tr22b",
      cid: "bafyreidct2xaz5tzmjwoon6sgvkaagihkj6kap2n445xph6ormjmx2tzga",
      record: { text: "Just spotted my first bluebird of the season." },
    },
  },
  {
    post: {
      uri: "at://did:web:birds.example/app.bsky.feed.post/3ki5l6q2tr22b",
      cid: "bafyreic5ps22cnca5v2umtbyu6mwu2mv2o4usl7i7c335a6x3ugtm6siwi",
      record: {
        text: "Does anyone know a good place to watch birds in the morning?",
      },
    },
  },
];

const sampleNotice =
  "Showing fictional posts. Their addresses work only in this example.";

// The static page has no pending request. The browser starts one on hydration.
const idle = AsyncResult.initial<Feed>();

const feedAtom = Atom.runtime(clientLayer)
  .atom(readFeed)
  .pipe(
    Atom.setIdleTTL(Duration.zero),
    Atom.withServerValue(() => idle),
  );

type Result = Atom.Type<typeof feedAtom>;

function message(result: Result) {
  const error = Option.getOrUndefined(AsyncResult.error(result));

  if (Cause.isTimeoutError(error)) return "Bluesky did not respond in time.";

  if (
    Predicate.isTagged(error, "XrpcResponseError") &&
    error.reason === "schema"
  ) {
    return "Bluesky returned an unexpected feed format.";
  }

  return "Could not load the Bluesky feed.";
}

function status(result: Result) {
  if (AsyncResult.isInitial(result))
    return result.waiting ? "Loading posts…" : sampleNotice;

  const snapshot = AsyncResult.isSuccess(result)
    ? result
    : Option.getOrUndefined(result.previousSuccess);

  if (result.waiting) return snapshot ? "Refreshing posts…" : "Loading posts…";

  if (!snapshot) return `${message(result)} ${sampleNotice}`;

  const time = new Intl.DateTimeFormat(undefined, {
    timeStyle: "medium",
  }).format(snapshot.timestamp);

  if (AsyncResult.isFailure(result)) {
    return snapshot.value.length
      ? `Refresh failed. Showing posts fetched at ${time}. ${message(result)}`
      : `Refresh failed. The request at ${time} returned no posts. ${message(result)}`;
  }

  const count = snapshot.value.length;

  return count
    ? `${count} ${count === 1 ? "post" : "posts"} returned (up to ${params.limit} requested). Updated at ${time}.`
    : `This request returned no posts. Updated at ${time}.`;
}

// Keep the reader in this panel when live posts replace a focused sample.
const trackRecord: RefCallback<HTMLElement> = (summary) => () => {
  if (summary?.matches(":focus"))
    summary
      .closest(".feed")
      ?.querySelector<HTMLElement>(".feed-request summary")
      ?.focus();
};

function Posts({ feed }: { feed: Feed }) {
  return (
    <>
      {Arr.map(feed, ({ post }, index) => (
        <article key={post.uri} className="feed-post">
          <p dir="auto">{post.record.text || "This post has no text."}</p>
          <details>
            <summary
              ref={trackRecord}
              aria-label={`Record details for post ${index + 1}`}
            >
              <ChevronRight size={18} aria-hidden="true" />
              Record details
            </summary>
            <dl>
              <dt>Record address (AT URI)</dt>
              <dd>{post.uri}</dd>
              <dt>Content identifier (CID)</dt>
              <dd>{post.cid}</dd>
            </dl>
          </details>
        </article>
      ))}
    </>
  );
}

export function BlueskyFeed() {
  const result = useAtomValue(feedAtom);
  const refresh = useAtomRefresh(feedAtom);
  const feed = Option.getOrUndefined(AsyncResult.value(result));
  const loading = result.waiting;
  const failed = !loading && AsyncResult.isFailure(result);

  return (
    <Card
      render={<section />}
      className="feed gap-0 py-0"
      aria-label="Bluesky feed"
    >
      <CardHeader className="feed-header">
        <div>
          <CardTitle className="text-xl leading-snug tracking-tight">
            {feed ? `@${params.actor}` : "Sample posts"}
          </CardTitle>
          <CardDescription className="text-label leading-normal" role="status">
            {status(result)}
          </CardDescription>
        </div>
        {(loading || !AsyncResult.isInitial(result)) && (
          <CardAction className="self-center">
            <Button disabled={loading} focusableWhenDisabled onClick={refresh}>
              <RefreshCw size={16} aria-hidden="true" />
              {failed ? "Retry" : "Refresh"}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <details className="feed-request">
        <summary>
          <Braces size={18} aria-hidden="true" />
          {failed ? "Last request" : "Inspect request"}
          <ChevronRight size={18} aria-hidden="true" />
        </summary>
        <dl>
          <dt>GET</dt>
          <dd>
            {origin}/xrpc/{getAuthorFeed.nsid}
          </dd>
          <dt>actor</dt>
          <dd>{params.actor}</dd>
          <dt>filter</dt>
          <dd>{params.filter}</dd>
          <dt>limit</dt>
          <dd>{params.limit}</dd>
        </dl>
      </details>
      <Posts feed={feed ?? samples} />
    </Card>
  );
}
