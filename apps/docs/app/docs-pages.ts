import { Array as Arr, Record, String as Text } from "effect";
import apiModules from "./content/reference/generated/index.json" with { type: "json" };

export interface Page {
  slug: string;
  title: string;
  description: string;
  section: string;
  packageName?: string;
  file?: string;
  previous?: string;
  next?: string;
}

export const pagePath = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

// Keep the full generated summaries in the articles and API search index.
const apiPreviews = new Map([
  [
    "reference/lexcbor",
    "Encode and decode AT Protocol DRISL-CBOR blocks with Effect Schema and convert between CID strings and native links.",
  ],
  [
    "reference/lexicon",
    "Build typed AT Protocol records and unions with Effect Schema, define record keys and validate JSON against a Lexicon.",
  ],
  [
    "reference/repo",
    "Read, write and stream AT Protocol records on a personal data server (PDS). Decode each record with your own schema.",
  ],
  [
    "reference/signedrepo",
    "Read repository snapshots, stage signed writes on a personal data server and verify repository events on a Relay.",
  ],
  [
    "reference/syntax",
    "Validate AT Protocol handles, DIDs, record URIs and timestamps locally with Effect Schema.",
  ],
  [
    "reference/tid",
    "Generate sortable AT Protocol record keys and repository revisions. Validate a timestamp identifier (TID) and inspect its parts.",
  ],
  [
    "reference/xrpc",
    "Define XRPC queries, procedures and WebSocket subscriptions once and share them between a TypeScript client and server.",
  ],
  [
    "reference/xrpcclient",
    "Call XRPC queries, procedures and subscriptions with Effect. Choose a server per request or use an authenticated session.",
  ],
]);

export const docsPages: ReadonlyArray<Page> = [
  {
    slug: "",
    title: "Get started",
    description:
      "Follow a post from its author’s server through a Relay to a Bluesky feed, then choose an effect-atproto tutorial for your client or server.",
    section: "Overview",
    file: "content/overview.mdx",
  },
  {
    slug: "how-to/workspace",
    title: "Set up a Node.js project",
    description:
      "Install @effect-atproto/core and Effect with npm, check your TypeScript configuration and run a Node.js example.",
    section: "Overview",
    previous: "",
  },
  {
    slug: "tutorials/profile",
    title: "Read a public Bluesky profile",
    description:
      "Use TypeScript and Effect to look up a Bluesky account’s handle and decentralized identifier (DID) without signing in.",
    section: "Tutorials",
    previous: "",
    next: "tutorials/feed",
  },
  {
    slug: "tutorials/subscribe",
    title: "Follow repository changes",
    description:
      "Open an AT Protocol WebSocket subscription in TypeScript and read a repository event from a live Relay or a local replay.",
    section: "Tutorials",
    previous: "",
    next: "how-to/apply-posts",
  },
  {
    slug: "tutorials/serve-query",
    title: "Serve a typed query of your own",
    description:
      "Define an XRPC query once, serve it with a local Node.js handler and call it from a TypeScript client.",
    section: "Tutorials",
    previous: "",
    next: "explanation/xrpc",
  },
  {
    slug: "tutorials/verify-update",
    title: "Persist and verify a repository update",
    description:
      "Sign a repository commit, verify the update and reopen the saved repository in a new process to read the post.",
    section: "Tutorials",
    previous: "",
  },
  {
    slug: "how-to/find-operation",
    title: "Find and call an operation",
    description:
      "Find an AT Protocol operation in a Lexicon, match it to the right XRPC client method and send a typed request.",
    section: "How-to guides",
    previous: "explanation/xrpc",
  },
  {
    slug: "how-to/resolve-handle",
    title: "Resolve a handle",
    description:
      "Resolve a Bluesky handle to a DID and check that the DID document claims the same handle.",
    section: "How-to guides",
    next: "how-to/xrpc-errors",
  },
  {
    slug: "how-to/read-record",
    title: "Read a repository record",
    description:
      "Use an AT URI to read a post from its author’s personal data server and compare the record with the version in a feed.",
    section: "How-to guides",
    previous: "tutorials/feed",
  },
  {
    slug: "how-to/xrpc-errors",
    title: "Handle XRPC errors",
    description:
      "Handle a missing Bluesky account separately from network failures and other XRPC errors in an Effect program.",
    section: "How-to guides",
    previous: "how-to/resolve-handle",
  },
  {
    slug: "how-to/apply-posts",
    title: "Decode post records from repository events",
    description:
      "Find posts in a repository commit, decode their records from the CAR archive and handle deletes using the record address.",
    section: "How-to guides",
    previous: "tutorials/subscribe",
    next: "how-to/resume-consumer",
  },
  {
    slug: "how-to/resume-consumer",
    title: "Resume a consumer after a disconnect",
    description:
      "Save a checkpoint with your data and resume an AT Protocol repository subscription after a connection drops.",
    section: "How-to guides",
    previous: "how-to/apply-posts",
  },
  {
    slug: "explanation/xrpc",
    title: "How a client and server share a query",
    description:
      "See how XRPC defines the HTTP request and response for a Bluesky profile query and how a client and server use the same descriptor.",
    section: "Explanation",
    previous: "tutorials/serve-query",
    next: "how-to/find-operation",
  },
  {
    slug: "tutorials/feed",
    title: "Fetch recent posts",
    description:
      "Fetch recent Bluesky posts and replies without signing in. Try the live feed or inspect sample posts and the TypeScript behind the request.",
    section: "Examples",
    previous: "tutorials/profile",
    next: "how-to/read-record",
  },
  {
    slug: "tutorials/stack",
    title: "Combine two XRPC subscriptions with Effect Stream",
    description:
      "Run two local servers, merge their XRPC subscriptions with Effect Stream and watch an edited post reach a shared timeline.",
    section: "Examples",
    previous: "",
  },
  {
    slug: "reference",
    title: "API reference",
    description:
      "Search effect-atproto by package, module or symbol. Find AT Protocol operations in core and Bluesky profiles and posts in bsky.",
    section: "API reference",
    file: "content/reference/index.mdx",
  },
  ...Arr.map(apiModules, ({ slug, title, description, packageName }) => ({
    slug,
    packageName,
    title,
    description: apiPreviews.get(slug) ?? description,
    section: "API reference",
    file: "content/reference/generated/" + Text.toLowerCase(title) + ".mdx",
  })),
];

export const docsSections = Record.toEntries(
  Arr.groupBy(docsPages, (page) => page.packageName ?? page.section),
);
