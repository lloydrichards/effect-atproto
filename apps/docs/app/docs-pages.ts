export interface Page {
  slug: string;
  title: string;
  section: string;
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
];
