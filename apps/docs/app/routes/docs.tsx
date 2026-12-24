import { PageMetadata } from "../components/page-metadata";
import { Mermaid } from "../components/mermaid";
import { Array as Arr, Option, String as Text } from "effect";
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
import { useEffect, useRef } from "react";
import {
  Link,
  NavigationType,
  Outlet,
  useLocation,
  useNavigationType,
} from "react-router";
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

const decodeFragment = Option.liftThrowable(decodeURIComponent);

export default function Docs() {
  const location = useLocation();
  const { pathname } = location;
  const navigation = useNavigationType();
  const main = useRef<HTMLElement>(null);

  // ScrollRestoration positions the page, but Tab can still start at the old
  // link. Leave history traversal and search replacements to the browser.
  useEffect(() => {
    if (navigation !== NavigationType.Push || !main.current) return;

    const id = Option.getOrUndefined(
      decodeFragment(Text.slice(location.hash, 1)),
    );

    const heading = id
      ? main.current.ownerDocument.getElementById(id)
      : main.current.querySelector("h1");

    heading?.focus({ preventScroll: true });
  }, [location, navigation]);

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
        ref={main}
        id="main"
        tabIndex={-1}
        className="docs-article"
        data-reference={reference || undefined}
      >
        {page && (
          <PageMetadata
            path={pagePath(page.slug)}
            title={`${page.title}${reference && page.slug !== "reference" ? " API" : ""} | effect-atproto`}
            description={page.description}
          />
        )}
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
