import { Mermaid } from "../components/mermaid";
import { Array as Arr, Option } from "effect";
import { MDXProvider } from "@mdx-js/react";
import type { ComponentProps } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { CodeBlock } from "../components/code-block";
import { DocsNavigation } from "../components/docs-navigation";
import { docsPages, pagePath } from "../docs-pages";
import "./article.css";

const components = {
  pre: CodeBlock,
  mermaid: Mermaid,
  table: (props: ComponentProps<"table">) => (
    <div className="table-scroll" role="region" aria-label="Table" tabIndex={0}>
      <table {...props} />
    </div>
  ),
};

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

  const next = docsPages[current + 1];
  const previous = docsPages[current - 1];

  return (
    <DocsNavigation current={docsPages[current]?.slug ?? ""}>
      <main id="main" tabIndex={-1} className="docs-article">
        <title>{`${docsPages[current]?.title ?? "Documentation"} | Effect × AT Protocol`}</title>
        <MDXProvider components={components}>
          <Outlet />
        </MDXProvider>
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
      </main>
    </DocsNavigation>
  );
}
