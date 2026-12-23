import { Array as Arr, String as Text } from "effect";
import apiModules from "./content/reference/generated/index.json";

export interface Page {
  slug: string;
  title: string;
  section: string;
  file?: string;
}

export const docsPages: ReadonlyArray<Page> = [
  {
    slug: "tutorials/profile",
    title: "Read a Bluesky profile",
    section: "Tutorials",
  },
  {
    slug: "tutorials/stack",
    title: "Run the two-PDS stack",
    section: "Tutorials",
  },
  {
    slug: "reference",
    title: "API reference",
    section: "Reference",
    file: "content/reference/index.mdx",
  },
  ...Arr.map(apiModules, ({ slug, title }) => ({
    slug,
    title,
    section: "API modules",
    file: "content/reference/generated/" + Text.toLowerCase(title) + ".mdx",
  })),
];
