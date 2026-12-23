import { Array as Arr, Option, String as Text } from "effect";
import GithubSlugger from "github-slugger";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse);

function plainText(node) {
  if (node.type === "break") return " ";

  if (node.type === "html") return "";

  return node.value ?? node.alt ?? node.children?.map(plainText).join("") ?? "";
}

function descriptionOf(node) {
  if (node?.type !== "paragraph") return "";

  // Members without JSDoc can start directly with a generated label.
  const first = node.children[0];

  if (
    first.type === "strong" &&
    ["Signature", "Example"].includes(plainText(first))
  )
    return "";

  return plainText(node).replace(/\s+/gu, " ").trim();
}

// Keep the original Markdown source, including fenced examples and their spacing.
export function parseModule(text, file) {
  const nodes = parser.parse(text).children;

  const start = Option.getOrUndefined(
    Arr.findFirst(
      nodes,
      (node) =>
        node.type === "heading" && plainText(node).endsWith(".ts overview"),
    ),
  );

  const toc = Option.getOrElse(
    Arr.findFirstIndex(
      nodes,
      (node) =>
        node.type === "heading" &&
        plainText(node) === "Exports Grouped by Category",
    ),
    () => -1,
  );

  const separator = nodes[toc - 1];

  if (!start || separator?.type !== "thematicBreak")
    throw new Error("Unexpected docgen overview in " + file);

  const overview = text
    .slice(start.position.end.offset, separator.position.start.offset)
    .trim();

  const headings = Arr.filter(
    nodes.slice(toc + 1),
    (node) => node.type === "heading" && node.depth <= 2,
  );

  const sections = [];
  let category;

  for (const [index, heading] of headings.entries()) {
    const title = plainText(heading).replace(/^~~(.+?)~~/u, "$1 (deprecated)");

    if (heading.depth === 1) {
      category = title;
      continue;
    }

    if (!category) throw new Error("Missing docgen category in " + file);

    const body = text
      .slice(
        heading.position.end.offset,
        headings[index + 1]?.position.start.offset,
      )
      .trim();

    sections.push({ name: title.split(" ")[0], title, category, body });
  }

  if (!overview || !sections.length)
    throw new Error("Incomplete docgen module " + file);

  return { overview, sections };
}

function renderMember(
  { name: owner, title, body },
  { name, slugger, symbols, category },
) {
  const nodes = parser.parse(body).children;

  symbols.push({
    title,
    id: slugger.slug(title),
    category,
    description: descriptionOf(nodes[0]),
  });

  const headings = [];

  Arr.forEach(nodes, (node, index) => {
    if (node.type !== "heading") return;

    headings.push(node);
    const member = plainText(node);
    symbols.push({
      title: owner === name ? member : owner + "." + member,
      id: slugger.slug(member),
      category,
      description: descriptionOf(nodes[index + 1]),
    });
  });

  // Demote member headings with their owner, leaving code untouched.
  const content = category
    ? Arr.reduce(Arr.reverse(headings), body, (text, node) => {
        const offset = node.position.start.offset;

        return text.slice(0, offset) + "#" + text.slice(offset);
      })
    : body;

  return [(category ? "### " : "## ") + title, content];
}

export function renderPage({
  name,
  overview,
  imports,
  sections,
  related = [],
}) {
  const slugger = new GithubSlugger();
  const symbols = [];
  const categories = Map.groupBy(sections, (section) => section.category);
  const grouped = categories.size > 1 || !categories.has("utils");

  // Count page and overview headings too, matching rehype-slug's duplicate IDs.
  slugger.slug(name);

  const nodes = parser.parse(overview).children;
  const headings = Arr.filter(nodes, (node) => node.type === "heading");

  Arr.forEach(headings, (node) => slugger.slug(plainText(node)));

  const introEnd = headings[0]?.position.start.offset ?? overview.length;

  const intro = [
    `# ${name}`,
    overview.slice(0, introEnd).trim(),
    imports,
    overview.slice(introEnd),
  ];

  const body = Arr.flatMap([...categories], ([category, entries]) => {
    const title = category === "utils" ? "Other exports" : category;

    if (grouped) slugger.slug(title);

    const content = Arr.flatMap(entries, (item) =>
      renderMember(item, {
        name,
        slugger,
        symbols,
        category: grouped ? title : "",
      }),
    );

    return grouped ? ["## " + title, ...content] : content;
  });

  const parts = [...intro, ...body];

  if (related.length)
    parts.push(
      "## Related guides",
      Arr.join(
        Arr.map(related, ([label, href]) => `- [${label}](${href})`),
        "\n",
      ),
    );

  return {
    title: name,
    slug: "reference/" + name.toLowerCase(),
    description: descriptionOf(nodes[0]),
    symbols,
    mdx: Arr.join(Arr.filter(parts, Boolean), "\n\n") + "\n",
  };
}

function symbolLinks(pages) {
  const links = new Map();

  Arr.forEach(pages, (page) => {
    Arr.forEach(page.symbols, ({ title, id }) => {
      const name = Text.split(title, " ")[0];
      const path = "/docs/" + page.slug + "#" + id;
      const key = page.title + "." + name;

      // Value declarations take precedence over their decoded type alias.
      if (!links.has(key) || name === title) links.set(key, path);

      if (page.direct.includes(name)) links.set(name, links.get(key));
    });
  });

  return links;
}

// Docgen reduces {@link ...} to inline code. Recover the target from the source
// comment, then link only inline code outside Markdown links and code blocks.
export function linkPages(pages) {
  const links = symbolLinks(pages);

  for (const page of pages) {
    const edits = [];

    function visit(node) {
      if (
        node.type === "link" ||
        node.type === "linkReference" ||
        node.type === "heading"
      )
        return;

      if (node.type === "inlineCode") {
        const target = page.references.get(node.value);

        if (!target) return;

        const href = links.get(page.title + "." + target) ?? links.get(target);

        if (!href)
          throw new Error(`Unknown JSDoc link ${page.title}: ${target}`);

        const { start, end } = node.position;
        const url = href.replace("/docs/" + page.slug + "#", "#");

        edits.push([
          start.offset,
          end.offset,
          `[${page.mdx.slice(start.offset, end.offset)}](${url})`,
        ]);
      }

      node.children?.forEach(visit);
    }

    visit(parser.parse(page.mdx));

    for (const [start, end, link] of Arr.reverse(edits)) {
      page.mdx = page.mdx.slice(0, start) + link + page.mdx.slice(end);
    }
  }
}
