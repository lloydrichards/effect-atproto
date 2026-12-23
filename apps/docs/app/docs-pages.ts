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
    slug: "tutorials/profile",
    title: "Read a public Bluesky profile",
    section: "Tutorials",
    previous: "",
    next: "tutorials/feed",
  },
  {
    slug: "tutorials/feed",
    title: "Fetch recent posts",
    section: "Tutorials",
    previous: "tutorials/profile",
    next: "tutorials/subscribe",
  },
  {
    slug: "tutorials/subscribe",
    title: "Follow repository changes",
    section: "Tutorials",
    previous: "tutorials/feed",
    next: "how-to/apply-posts",
  },
  {
    slug: "tutorials/stack",
    title: "Publish from two servers to one timeline",
    section: "Tutorials",
    previous: "",
    next: "explanation/timeline",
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
    previous: "explanation/timeline",
    next: "how-to/custom-timeline",
  },
  {
    slug: "how-to/workspace",
    title: "Set up a Node.js project",
    section: "How-to guides",
    previous: "",
    next: "how-to/resolve-handle",
  },
  {
    slug: "how-to/find-operation",
    title: "Find and call an operation",
    section: "How-to guides",
    previous: "explanation/xrpc",
    next: "how-to/read-record",
  },
  {
    slug: "how-to/resolve-handle",
    title: "Resolve a handle",
    section: "How-to guides",
    previous: "how-to/workspace",
    next: "how-to/xrpc-errors",
  },
  {
    slug: "how-to/read-record",
    title: "Read a repository record",
    section: "How-to guides",
    previous: "how-to/find-operation",
  },
  {
    slug: "how-to/xrpc-errors",
    title: "Handle XRPC errors",
    section: "How-to guides",
    previous: "how-to/resolve-handle",
  },
  {
    slug: "how-to/apply-posts",
    title: "Apply post changes to a local view",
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
    slug: "how-to/custom-timeline",
    title: "Build a timeline that selects different posts",
    section: "How-to guides",
    previous: "tutorials/verify-update",
  },
  {
    slug: "how-to/trace-write",
    title: "Trace a local write",
    section: "How-to guides",
    previous: "explanation/timeline",
  },
  {
    slug: "explanation/timeline",
    title: "Why a post can be missing from the timeline",
    section: "Explanation",
    previous: "tutorials/stack",
    next: "tutorials/verify-update",
  },
  {
    slug: "explanation/xrpc",
    title: "How a client and server share a query",
    section: "Explanation",
    previous: "tutorials/serve-query",
    next: "how-to/find-operation",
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
