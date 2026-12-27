import { Array as Arr } from "effect";
import {
  ArrowUpRight,
  BookOpen,
  Braces,
  GraduationCap,
  Lightbulb,
  Package,
  PanelsTopLeft,
  Search,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, type ReactNode, type createRef } from "react";
import { Link, useLocation } from "react-router";
import { docsPages, pagePath } from "../docs-pages";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "./atoms/sidebar";
import { Wordmark } from "./atoms/wordmark";
import { ThemeToggle } from "./theme-toggle";
import "./docs-navigation.css";

const repository = "https://github.com/lloydrichards/effect-atproto";

const sectionIcons = new Map([
  ["Tutorials", GraduationCap],
  ["How-to guides", Wrench],
  ["Explanation", Lightbulb],
  ["Examples", PanelsTopLeft],
  ["API reference", Braces],
]);

const groups = Arr.map(
  Arr.dedupe(Arr.map(docsPages, (page) => page.section)),
  (section) => ({
    section,
    Icon: sectionIcons.get(section),
    pages: Arr.filter(docsPages, (page) => page.section === section),
  }),
);

function PageLinks({
  current,
  active,
}: {
  current: string;
  active: ReturnType<typeof createRef<HTMLAnchorElement>>;
}) {
  const { mode, sheet } = useSidebar();

  useEffect(() => {
    // scrollIntoView also moves the next Tab away from a linked article heading.
    const link = active.current;
    const viewport = link?.closest('[data-slot="scroll-area-viewport"]');

    if (!link || !viewport) return;

    const scroller =
      viewport.scrollHeight > viewport.clientHeight
        ? viewport
        : link.closest('[data-sidebar="sidebar"]');

    if (!scroller) return;

    const item = link.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();

    if (item.top < bounds.top || item.bottom > bounds.bottom) {
      scroller.scrollTop +=
        item.top - bounds.top - (bounds.height - item.height) / 2;
    }
  }, [current, active]);

  return (
    <SidebarContent label="Documentation">
      {Arr.map(groups, ({ section, pages, Icon }) => (
        <SidebarGroup key={section}>
          {section !== "Overview" && (
            <SidebarGroupLabel>
              {Icon && <Icon size={18} aria-hidden="true" />}
              {section}
            </SidebarGroupLabel>
          )}
          <SidebarMenu>
            {Arr.map(pages, ({ slug, title }) => (
              <SidebarMenuItem key={slug}>
                <SidebarMenuButton
                  render={
                    <Link
                      to={pagePath(slug)}
                      reloadDocument={mode === "static"}
                    />
                  }
                  ref={current === slug ? active : undefined}
                  isActive={current === slug}
                  onClick={mode === "mobile" ? () => sheet.close() : undefined}
                >
                  {slug === "" && <BookOpen size={16} aria-hidden="true" />}
                  {slug === "how-to/workspace" && (
                    <Terminal size={16} aria-hidden="true" />
                  )}
                  {slug === "reference" ? (
                    <>
                      <Search size={16} aria-hidden="true" />
                      Search all symbols
                    </>
                  ) : (
                    title
                  )}
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </SidebarContent>
  );
}

function DocsSidebar({ current }: { current: string }) {
  const { mode, sheet } = useSidebar();
  const active = useRef<HTMLAnchorElement>(null);
  const location = useLocation();

  useEffect(() => {
    if (mode === "mobile") sheet.close();
  }, [mode, location, sheet]);

  return (
    <Sidebar
      initialFocus={active}
      label="Browse documentation"
      description="Tutorials, guides, explanations and API reference"
    >
      <SidebarHeader className="text-ink">
        <Wordmark />
      </SidebarHeader>
      <PageLinks current={current} active={active} />
      <SidebarFooter className="bg-sidebar">
        <a href="https://lloydrichards.dev">
          lloydrichards.dev <ArrowUpRight size={14} />
        </a>
        {mode === "mobile" && <a href={repository}>GitHub</a>}
        <a href="https://www.npmjs.com/package/@effect-atproto/core">
          <Package size={16} /> npm
        </a>
      </SidebarFooter>
    </Sidebar>
  );
}

export function DocsNavigation({
  current,
  children,
}: {
  current: string;
  children: ReactNode;
}) {
  return (
    <SidebarProvider>
      <DocsSidebar current={current} />
      <SidebarInset>
        <header className="docs-toolbar">
          <SidebarTrigger />
          <Wordmark />
          <Link
            to="/docs/reference"
            className="api-shortcut"
            aria-label="API reference"
          >
            <Search size={18} aria-hidden="true" />
            <span>
              API<span> reference</span>
            </span>
          </Link>
          <Link to="/docs/tutorials/feed">Recent posts</Link>
          <a href={repository}>
            GitHub <ArrowUpRight size={16} />
          </a>
          <ThemeToggle />
        </header>
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
