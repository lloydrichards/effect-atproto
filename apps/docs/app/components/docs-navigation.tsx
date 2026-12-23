import { Button } from "~/components/atoms/button";
import { Array as Arr } from "effect";
import {
  ArrowUpRight,
  BookOpen,
  Menu,
  Package,
  PanelLeft,
  Search,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { docsPages, pagePath } from "../docs-pages";
import { ThemeToggle } from "./theme-toggle";
import "./docs-navigation.css";

const repository = "https://github.com/lloydrichards/effect-atproto";
const sections = Arr.dedupe(Arr.map(docsPages, (page) => page.section));

function Brand() {
  return (
    <Link className="wordmark" to="/">
      <img src="/mark.svg" width="29" height="29" alt="" />
      effect-atproto
    </Link>
  );
}

function Sidebar({ current, close }: { current: string; close?: () => void }) {
  const active = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  return (
    <div className="docs-sidebar">
      <div className="sidebar-brand">
        <Brand />
        {close && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close documentation"
            onClick={close}
          >
            <X size={20} />
          </Button>
        )}
      </div>
      <nav aria-label="Documentation">
        {Arr.map(sections, (section) => (
          <section key={section}>
            {section !== "Overview" && <h2>{section}</h2>}
            {Arr.map(
              Arr.filter(docsPages, (page) => page.section === section),
              ({ slug, title }) => (
                <Link
                  key={slug}
                  to={pagePath(slug)}
                  ref={current === slug ? active : undefined}
                  aria-current={current === slug ? "page" : undefined}
                  onClick={close}
                >
                  {slug === "" && <BookOpen size={16} aria-hidden="true" />}
                  {slug === "reference" ? (
                    <>
                      <Search size={16} aria-hidden="true" />
                      Search all symbols
                    </>
                  ) : (
                    title
                  )}
                </Link>
              ),
            )}
          </section>
        ))}
      </nav>
      <footer>
        <a href="https://lloydrichards.dev">
          lloydrichards.dev <ArrowUpRight size={14} />
        </a>
        {close && <a href={repository}>GitHub</a>}
        <a href="https://www.npmjs.com/package/effect-atproto">
          <Package size={16} /> npm
        </a>
      </footer>
    </div>
  );
}

export function DocsNavigation({
  current,
  children,
}: {
  current: string;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);

  function close() {
    drawer.current?.close();
  }

  function open() {
    const dialog = drawer.current;
    dialog?.showModal();
    dialog
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest" });
  }

  useEffect(() => {
    const desktop =
      drawer.current?.ownerDocument.defaultView?.matchMedia(
        "(min-width: 60rem)",
      );

    desktop?.addEventListener("change", close);

    return () => desktop?.removeEventListener("change", close);
  }, []);

  return (
    <div className="docs-layout" data-collapsed={collapsed}>
      <aside className="desktop-menu" id="docs-menu">
        {!collapsed && <Sidebar current={current} />}
      </aside>
      <dialog
        className="docs-drawer"
        aria-label="Browse documentation"
        ref={drawer}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <Sidebar current={current} close={close} />
      </dialog>
      <div className="docs-body">
        <header className="docs-toolbar">
          <Button
            variant="ghost"
            size="icon"
            className="sidebar-toggle"
            aria-controls="docs-menu"
            aria-expanded={!collapsed}
            aria-label="Toggle sidebar"
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft size={19} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="drawer-toggle"
            aria-haspopup="dialog"
            aria-label="Browse documentation"
            onClick={open}
          >
            <Menu size={21} />
          </Button>
          <Brand />
          <Link to="/docs/tutorials/feed">Live feed</Link>
          <a href={repository}>
            GitHub <ArrowUpRight size={16} />
          </a>
          <ThemeToggle />
        </header>
        {children}
      </div>
    </div>
  );
}
