import { Array as Arr, Option } from "effect";
import { expect, it } from "vitest";
import { linkPages, parseModule, renderPage } from "../markdown.mjs";
import pages from "../../../apps/docs/app/content/reference/generated/index.json" with { type: "json" };

import client from "../../../apps/docs/app/content/reference/generated/xrpcclient.mdx?raw";
import syntax from "../../../apps/docs/app/content/reference/generated/syntax.mdx?raw";
import repo from "../../../apps/docs/app/content/reference/generated/signedrepo.mdx?raw";

const fixture = `## Example.ts overview

Choose \`make\` or \`Syntax.Handle\`.

## Quickstart

~~~ts
// A fence can contain a heading.
## example
~~~

---

## Exports Grouped by Category

---

# Constructors

## make

See [\`existing\`](#make).

# utils

## read

Reads a value.`;

function example() {
  const module = parseModule(fixture, "Example.ts");

  return {
    ...renderPage({ ...module, name: "Example", imports: "" }),
    direct: [],
    references: new Map([
      ["make", "make"],
      ["Syntax.Handle", "Syntax.Handle"],
    ]),
  };
}

it("retains overview sections and mixed categories without indexing prose or fenced code", () => {
  const page = example();

  expect(page.mdx).toContain("## Quickstart");
  expect(page.mdx).toContain("## Constructors\n\n### make");
  expect(page.mdx).toContain("## Other exports\n\n### read");
  expect(page.symbols).toEqual([
    { title: "make", id: "make" },
    { title: "read", id: "read" },
  ]);
});

it("resolves local and qualified links to the value even if the decoded type comes first", () => {
  const page = example();

  const target = {
    title: "Syntax",
    slug: "reference/syntax",
    symbols: [
      { title: "Handle (type alias)", id: "handle-type-alias" },
      { title: "Handle", id: "handle" },
    ],
    direct: [],
    references: new Map(),
    mdx: "",
  };

  linkPages([page, target]);
  expect(page.mdx).toContain("[`make`](#make)");
  expect(page.mdx).toContain(
    "[`Syntax.Handle`](/docs/reference/syntax#handle)",
  );
  expect(page.mdx).toContain("[`existing`](#make)");
});

it("rejects unresolved references and missing docgen sections", () => {
  expect(() => linkPages([example()])).toThrow("Syntax.Handle");
  expect(() => parseModule("## Broken.ts overview", "Broken.ts")).toThrow(
    "Broken.ts",
  );
});

it("shows service notes, source positions, error tags and re-exported payloads", () => {
  expect(client).toMatch(
    /### query[\s\S]*?`CallOptions` — The destination[\s\S]*?\[Source\]\([^)]*XrpcClient\.ts#L\d+\)\n\n#{3,4} procedure/u,
  );
  expect(client).toContain('Data.TaggedError("XrpcRequestError")');
  expect(client).toContain(
    'readonly reason: "origin" | "nsid" | "params" | "input"',
  );
  expect(client).toContain("readonly retryAfter: Option.Option<string>");
  expect(repo).toContain('Data.TaggedError("SignedRepositoryError")');
  expect(syntax).toContain("type Handle = `${string}.${string}`");
});

it("keeps distinct anchors for an operation and a same-name descriptor", () => {
  const identity = Option.getOrUndefined(
    Arr.findFirst(pages, (page) => page.title === "Identity"),
  );

  expect(identity?.symbols).toContainEqual({
    title: "Resolver.resolveHandle",
    id: "resolvehandle",
  });
  expect(identity?.symbols).toContainEqual({
    title: "resolveHandle",
    id: "resolvehandle-1",
  });
});

it("keeps a quickstart, operation examples and related guides on the grouped pages", () => {
  expect(client).toContain("## Quickstart");
  expect(client).toContain("## Services\n\n### XrpcClient (class)");
  expect(client).toMatch(
    /#### subscribe\n[\s\S]*?\*\*Example\*\*[\s\S]*?client\.subscribe\(Sync\.subscribeRepos/u,
  );
  expect(client).toContain("## Related guides");
  expect(client).toContain("](/docs/how-to/xrpc-errors)");
  expect(syntax).toContain("## Schemas");
  expect(syntax).toContain("## Decoded types");
  expect(syntax).toContain(
    "[`Identity.Resolver`](/docs/reference/identity#resolver-class)",
  );
});
