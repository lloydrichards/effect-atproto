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
    next: "how-to/read-record",
  },
  {
    slug: "tutorials/stack",
    title: "Publish from two servers to one timeline",
    section: "Tutorials",
    previous: "",
    next: "explanation/timeline",
  },
  {
    slug: "how-to/workspace",
    title: "Set up the workspace examples",
    section: "How-to guides",
    previous: "",
    next: "how-to/resolve-handle",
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
    previous: "tutorials/feed",
  },
  {
    slug: "how-to/xrpc-errors",
    title: "Handle XRPC errors",
    section: "How-to guides",
    previous: "how-to/resolve-handle",
  },
  {
    slug: "how-to/trace-write",
    title: "Trace a local write",
    section: "How-to guides",
    previous: "explanation/timeline",
  },
  {
    slug: "explanation/timeline",
    title: "How two servers share a timeline",
    section: "Explanation",
    previous: "tutorials/stack",
    next: "how-to/trace-write",
  },
  {
    slug: "explanation/xrpc",
    title: "How XRPC descriptors work",
    section: "Explanation",
    previous: "tutorials/profile",
    next: "how-to/resolve-handle",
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
