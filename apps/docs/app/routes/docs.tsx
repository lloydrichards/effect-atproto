import { Mermaid } from "../components/mermaid";
import { Array as Arr, Option, String as Text } from "effect";
import { MDXProvider } from "@mdx-js/react";
import type { ComponentProps } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { ArrowLeft, ArrowRight, Menu } from "lucide-react";
import { CodeBlock } from "../components/code-block";
import { docsPages } from "../docs-pages";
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

function Contents({ current }: { current: string }) {
  const readingApi = Text.startsWith(current, "reference");

  const sections = readingApi
    ? ["Reference", "API modules"]
    : ["Tutorials", "How-to guides", "Explanation", "Reference"];

  return (
    <nav aria-label="Documentation">
      {Arr.map(sections, (section) => (
        <section key={section}>
          <h2>{section}</h2>
          {Arr.map(
            Arr.filter(docsPages, (p) => p.section === section),
            ({ slug, title }) => (
              <Link
                aria-current={current === slug ? "page" : undefined}
                key={slug}
                to={`/docs/${slug}`}
              >
                {title}
              </Link>
            ),
          )}
        </section>
      ))}
    </nav>
  );
}

export default function Docs() {
  const { pathname } = useLocation();

  const current = Option.getOrElse(
    Arr.findFirstIndex(
      docsPages,
      ({ slug }) =>
        pathname === `/docs/${slug}` || pathname === `/docs/${slug}/`,
    ),
    () => -1,
  );

  const next = docsPages[current + 1];
  const previous = docsPages[current - 1];

  return (
    <div className="wrap docs-layout">
      <aside>
        <div className="desktop-menu">
          <Contents current={docsPages[current]?.slug ?? ""} />
        </div>
        <details key={pathname} className="mobile-menu">
          <summary>
            <Menu size={18} /> Browse documentation
          </summary>
          <Contents current={docsPages[current]?.slug ?? ""} />
        </details>
      </aside>
      <main id="main" tabIndex={-1} className="docs-article">
        <title>{`${docsPages[current]?.title ?? "Documentation"} | Effect × AT Protocol`}</title>
        <MDXProvider components={components}>
          <Outlet />
        </MDXProvider>
        <nav aria-label="Adjacent pages" className="adjacent">
          {previous && (
            <Link to={`/docs/${previous.slug}`}>
              <ArrowLeft size={18} />
              {previous.title}
            </Link>
          )}
          {next && (
            <Link to={`/docs/${next.slug}`}>
              {next.title}
              <ArrowRight size={18} />
            </Link>
          )}
        </nav>
      </main>
    </div>
  );
}
