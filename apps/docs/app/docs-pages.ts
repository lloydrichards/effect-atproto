import { Array as Arr, String as Text } from "effect";
import apiModules from "./content/reference/generated/index.json";

export interface Page {
  slug: string;
  title: string;
  section: string;
  file?: string;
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
    title: "Read a Bluesky profile",
    section: "Tutorials",
  },
  {
    slug: "tutorials/feed",
    title: "Read a Bluesky feed",
    section: "Tutorials",
  },
  {
    slug: "tutorials/stack",
    title: "Run the two-PDS stack",
    section: "Tutorials",
  },
  {
    slug: "how-to/resolve-handle",
    title: "Resolve a handle",
    section: "How-to guides",
  },
  {
    slug: "how-to/read-record",
    title: "Read a repository record",
    section: "How-to guides",
  },
  {
    slug: "how-to/xrpc-errors",
    title: "Handle XRPC errors",
    section: "How-to guides",
  },
  {
    slug: "how-to/trace-write",
    title: "Trace a local write",
    section: "How-to guides",
  },
  {
    slug: "explanation/timeline",
    title: "How two servers share a timeline",
    section: "Explanation",
  },
  {
    slug: "explanation/xrpc",
    title: "How XRPC descriptors work",
    section: "Explanation",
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
