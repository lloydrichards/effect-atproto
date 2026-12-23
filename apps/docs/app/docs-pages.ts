import { Array as Arr, String as Text } from "effect";
import apiModules from "./content/reference/generated/index.json";

export interface Page {
  slug: string;
  title: string;
  section: string;
  file?: string;
  previous?: string;
  next?: string;
}

export const pagePath = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export const docsPages: ReadonlyArray<Page> = [
  {
    slug: "",
    title: "Get started",
    section: "Overview",
    file: "content/overview.mdx",
  },
  {
    slug: "how-to/workspace",
    title: "Set up a Node.js project",
    section: "Overview",
    previous: "",
  },
  {
    slug: "tutorials/profile",
    title: "Read a public Bluesky profile",
    section: "Tutorials",
    previous: "",
    next: "tutorials/feed",
  },
  {
    slug: "tutorials/subscribe",
    title: "Follow repository changes",
    section: "Tutorials",
    previous: "",
    next: "how-to/apply-posts",
  },
  {
    slug: "tutorials/serve-query",
    title: "Serve a typed query of your own",
    section: "Tutorials",
    previous: "",
    next: "explanation/xrpc",
  },
  {
    slug: "tutorials/verify-update",
    title: "Persist and verify a repository update",
    section: "Tutorials",
    previous: "",
  },
  {
    slug: "how-to/find-operation",
    title: "Find and call an operation",
    section: "How-to guides",
    previous: "explanation/xrpc",
  },
  {
    slug: "how-to/resolve-handle",
    title: "Resolve a handle",
    section: "How-to guides",
    next: "how-to/xrpc-errors",
  },
  {
    slug: "how-to/read-record",
    title: "Read a repository record",
    section: "How-to guides",
    previous: "tutorials/feed",
  },
  {
    slug: "how-to/xrpc-errors",
    title: "Handle XRPC errors",
    section: "How-to guides",
    previous: "how-to/resolve-handle",
  },
  {
    slug: "how-to/apply-posts",
    title: "Decode post records from repository events",
    section: "How-to guides",
    previous: "tutorials/subscribe",
    next: "how-to/resume-consumer",
  },
  {
    slug: "how-to/resume-consumer",
    title: "Resume a consumer after a disconnect",
    section: "How-to guides",
    previous: "how-to/apply-posts",
  },
  {
    slug: "explanation/xrpc",
    title: "How a client and server share a query",
    section: "Explanation",
    previous: "tutorials/serve-query",
    next: "how-to/find-operation",
  },
  {
    slug: "tutorials/feed",
    title: "Fetch recent posts",
    section: "Examples",
    previous: "tutorials/profile",
    next: "how-to/read-record",
  },
  {
    slug: "tutorials/stack",
    title: "Combine two XRPC subscriptions with Effect Stream",
    section: "Examples",
    previous: "",
  },
  {
    slug: "reference",
    title: "API reference",
    section: "API reference",
    file: "content/reference/index.mdx",
  },
  ...Arr.map(apiModules, ({ slug, title }) => ({
    slug,
    title,
    section: "API reference",
    file: "content/reference/generated/" + Text.toLowerCase(title) + ".mdx",
  })),
];
