import { Array as Arr, Record as Rec, String as Text } from "effect";

// Keep the site's reading order separate from the SDK's editor documentation.
// A missing symbol should fail generation instead of silently losing an entry.
const groups = {
  XrpcClient: {
    Services: ["XrpcClient"],
    Errors: [
      "XrpcRequestError",
      "XrpcTransportError",
      "XrpcRemoteError",
      "XrpcResponseError",
      "XrpcSubscriptionError",
    ],
    Types: ["XrpcError"],
  },
  Repo: {
    "Read records": [
      "describeRepo",
      "getRecord",
      "listRecords",
      "streamRecords",
    ],
    Collections: ["collection"],
    "Write records": [
      "createRecord",
      "putRecord",
      "deleteRecord",
      "applyWrites",
    ],
    Errors: ["RepeatedCursor"],
  },
};

const guides = {
  XrpcClient: [
    ["Read a Bluesky profile", "/docs/tutorials/profile"],
    ["Handle XRPC errors", "/docs/how-to/xrpc-errors"],
    ["How XRPC descriptors work", "/docs/explanation/xrpc"],
  ],
  Repo: [
    ["Read a repository record", "/docs/how-to/read-record"],
    ["Trace a local write", "/docs/how-to/trace-write"],
  ],
  Syntax: [
    ["Resolve a handle", "/docs/how-to/resolve-handle"],
    ["Read a repository record", "/docs/how-to/read-record"],
  ],
};

function orderSections(name, sections) {
  if (name === "Syntax") {
    return Arr.map(sections, (section) => ({
      ...section,
      category: Text.endsWith(section.title, "(type alias)")
        ? "Decoded types"
        : "Schemas",
    }));
  }

  const order = groups[name];

  if (!order) return sections;

  const remaining = Map.groupBy(sections, (section) => section.name);

  const sorted = Arr.flatMap(Rec.toEntries(order), ([category, members]) =>
    Arr.flatMap(members, (member) => {
      const entries = remaining.get(member);

      if (!entries)
        throw new Error(`Unknown reference entry ${name}.${member}`);

      remaining.delete(member);

      return Arr.map(entries, (section) => ({ ...section, category }));
    }),
  );

  if (remaining.size) {
    throw new Error(
      `Missing ${name} category for ${Arr.join([...remaining.keys()], ", ")}`,
    );
  }

  return sorted;
}

export function layout(name, sections) {
  return { sections: orderSections(name, sections), related: guides[name] };
}
