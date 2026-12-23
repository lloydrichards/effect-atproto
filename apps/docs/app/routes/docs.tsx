import { Mermaid } from "../components/mermaid";
import { Array as Arr, Option } from "effect";
import { MDXProvider } from "@mdx-js/react";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/atoms/table";
import { Link, Outlet, useLocation } from "react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { CodeBlock } from "../components/code-block";
import { Callout } from "../components/callout";
import { DocsNavigation } from "../components/docs-navigation";
import { docsPages, pagePath } from "../docs-pages";
import "./article.css";

const components = {
  callout: Callout,
  pre: CodeBlock,
  mermaid: Mermaid,
  table: Table,
  caption: TableCaption,
  thead: TableHeader,
  tbody: TableBody,
  tfoot: TableFooter,
  tr: TableRow,
  th: TableHead,
  td: TableCell,
};

const pageFor = (slug?: string) =>
  Option.getOrUndefined(Arr.findFirst(docsPages, (page) => page.slug === slug));

export default function Docs() {
  const { pathname } = useLocation();

  const current = Option.getOrElse(
    Arr.findFirstIndex(
      docsPages,
      ({ slug }) =>
        pathname === pagePath(slug) || pathname === pagePath(slug) + "/",
    ),
    () => -1,
  );

  const page = docsPages[current];
  const reference = page?.section === "API reference";
  const next = reference ? docsPages[current + 1] : pageFor(page?.next);
  const previous = reference ? docsPages[current - 1] : pageFor(page?.previous);

  return (
    <DocsNavigation current={page?.slug ?? ""}>
      <main
        id="main"
        tabIndex={-1}
        className="docs-article"
        data-reference={reference || undefined}
      >
        <title>{`${page?.title ?? "Documentation"} | Effect × AT Protocol`}</title>
        <MDXProvider components={components}>
          <Outlet />
        </MDXProvider>
        {(previous || next) && (
          <nav aria-label="Adjacent pages" className="adjacent">
            {previous && (
              <Link to={pagePath(previous.slug)}>
                <ArrowLeft size={18} />
                {previous.title}
              </Link>
            )}
            {next && (
              <Link to={pagePath(next.slug)}>
                {next.title}
                <ArrowRight size={18} />
              </Link>
            )}
          </nav>
        )}
      </main>
    </DocsNavigation>
  );
}
