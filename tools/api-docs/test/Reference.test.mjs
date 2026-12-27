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

it("indexes the opening paragraph and display categories without indexing quickstarts or fenced code", () => {
  const page = example();

  expect(page.mdx).toContain("## Quickstart");
  expect(page.mdx).toContain("## Constructors\n\n### make");
  expect(page.mdx).toContain("## Other exports\n\n### read");
  expect(page.description).toBe("Choose make or Syntax.Handle.");
  expect(page.symbols).toEqual([
    {
      title: "make",
      id: "make",
      category: "Constructors",
      description: "See existing.",
    },
    {
      title: "read",
      id: "read",
      category: "Other exports",
      description: "Reads a value.",
    },
  ]);
});

it.each(pages)(
  "includes a searchable summary for $title and each of its public entries",
  (page) => {
    expect(page.description).toMatch(/\S/u);

    for (const symbol of page.symbols) {
      expect(symbol.description, symbol.title).toMatch(/\S/u);
    }
  },
);

it("indexes grouped service operations with their own descriptions", () => {
  const xrpc = Option.getOrUndefined(
    Arr.findFirst(pages, (page) => page.title === "XrpcClient"),
  );

  expect(xrpc?.description).toContain(
    "Call XRPC endpoints with query, procedure and subscribe.",
  );
  expect(xrpc?.symbols).toContainEqual({
    title: "Client.query",
    id: "query-1",
    category: "Services",
    description:
      "Send a GET request and decode the result with the query's output schema. Pass params when the descriptor defines a parameter schema.",
  });
  expect(xrpc?.symbols).toContainEqual(
    expect.objectContaining({
      title: "SessionClient.query",
      id: "query-2",
      category: "Sessions",
    }),
  );
  expect(client).toContain("[`query`](#query)");
  expect(client).toContain("[`Client.query`](#query-1)");
  expect(client).toContain("[`SessionClient.query`](#query-2)");
  expect(client).toContain("[`Query`](#query-type-alias)");
  expect(client).toContain("[`SessionQuery`](#sessionquery-type-alias)");
  expect(client).toContain("readonly query: Query;");
  expect(client).toContain("readonly query: SessionQuery<E>;");
});

it.each([
  [
    "Identity",
    "DID documents",
    "DidDocument (interface)",
    "diddocument-interface",
  ],
  [
    "SignedRepo",
    "Writes",
    "RecordValue (type alias)",
    "recordvalue-type-alias",
  ],
  ["Lexicon", "Schemas", "Collection (type alias)", "collection-type-alias"],
  ["Lexicon", "Schemas", "TypedObject (type alias)", "typedobject-type-alias"],
  ["Repo", "Collections", "Endpoints (type alias)", "endpoints-type-alias"],
  ["Repo", "Collections", "Endpoint (type alias)", "endpoint-type-alias"],
  [
    "XrpcServer",
    "Routing",
    "RequireAccount (type alias)",
    "requireaccount-type-alias",
  ],
])(
  "indexes %s under %s with a dedicated anchor for %s",
  (moduleName, category, title, id) => {
    const page = Option.getOrUndefined(
      Arr.findFirst(pages, (entry) => entry.title === moduleName),
    );

    expect(page?.symbols).toContainEqual(
      expect.objectContaining({ title, id, category }),
    );
  },
);

it("omits signature labels and default docgen categories from search", () => {
  const page = renderPage({
    name: "Account",
    overview: "Account information.",
    imports: "",
    sections: [
      {
        name: "Account",
        title: "Account (class)",
        category: "utils",
        body: "An account.\n\n### did\n\n**Signature**\n\n~~~ts\nreadonly did: string;\n~~~",
      },
    ],
  });

  expect(page.symbols).toContainEqual({
    title: "did",
    id: "did",
    category: "",
    description: "",
  });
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
  const operations = client.slice(
    client.indexOf("## Operations"),
    client.indexOf("## Services"),
  );

  expect(operations).toContain("`Call.Query` — A query takes");
  expect(operations).toContain("`Call.Procedure` — A procedure takes");
  expect(client).toContain("`Call.Subscription` — A subscription takes");
  expect(operations).toMatch(
    /### query[\s\S]*?`Call\.Query` — A query takes[\s\S]*?\[Source\]\([^)]*XrpcClient\.ts#L\d+\)\n\n### procedure/u,
  );
  expect(client).toMatch(
    /### Query \(type alias\)[\s\S]*?`Call\.Query` — A query takes/u,
  );
  expect(client).toContain('Data.TaggedError("XrpcRequestError")');
  expect(client).toContain(
    'readonly reason: "origin" | "nsid" | "params" | "input"',
  );
  expect(client).toContain("readonly retryAfter: Option.Option<string>");
  expect(repo).toContain('Data.TaggedError("SignedRepositoryError")');
  expect(repo).toContain("#### layerFromKeypair");
  expect(syntax).toContain(
    'type Cid = string & Brand.Brand<"~effect-atproto/core/Syntax/Cid">',
  );
  expect(syntax).toContain("type Handle = `${string}.${string}`");
});

it("keeps distinct anchors for the resolver and its query descriptor", () => {
  const identity = Option.getOrUndefined(
    Arr.findFirst(pages, (page) => page.title === "Identity"),
  );

  expect(identity?.symbols).toContainEqual(
    expect.objectContaining({
      title: "Resolver.resolveHandle",
      id: "resolvehandle",
    }),
  );
  expect(identity?.symbols).toContainEqual(
    expect.objectContaining({
      title: "resolveHandleQuery",
      id: "resolvehandlequery",
    }),
  );
});

it("keeps a quickstart, operation examples and related guides on the grouped pages", () => {
  expect(client).toContain("## Quickstart");
  expect(client).toContain("## Operations\n\n### query");
  expect(client).toContain("### Client (class)");
  expect(client).toContain("### SessionClient (interface)");
  expect(client).not.toContain("{@link");
  expect(
    client.match(/Count downloaded bytes without buffering the blob/gu),
  ).toHaveLength(1);
  expect(client).toMatch(
    /### subscribe\n[\s\S]*?\*\*Example\*\*[\s\S]*?XrpcClient\.subscribe\(Sync\.subscribeRepos/u,
  );
  expect(client).toContain("## Related guides");
  expect(client).toContain("](/docs/how-to/xrpc-errors)");
  expect(syntax).toContain("## Schemas");
  expect(syntax).toContain("## Decoded types");
  expect(syntax).toContain(
    "[`Identity.Resolver`](/docs/reference/identity#resolver-class)",
  );
});
