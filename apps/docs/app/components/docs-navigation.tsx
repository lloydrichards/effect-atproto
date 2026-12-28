import { Array as Arr, Filter } from "effect";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Package,
  Search,
  Terminal,
} from "lucide-react";
import { useEffect, useRef, type ReactNode, type createRef } from "react";
import { Link, useLocation } from "react-router";
import { docsSections, pagePath, type Page } from "../docs-pages";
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

const [sections, packages] = Arr.partition(
  docsSections,
  Filter.fromPredicate(([, pages]) => !pages[0].packageName),
);

// scrollIntoView also moves the next Tab away from a linked article heading.
function revealInSidebar(target: Element) {
  const viewport = target.closest('[data-slot="scroll-area-viewport"]');

  if (!viewport) return;

  const scroller =
    viewport.scrollHeight > viewport.clientHeight
      ? viewport
      : target.closest('[data-sidebar="sidebar"]');

  if (!scroller) return;

  const item = target.getBoundingClientRect();
  const bounds = scroller.getBoundingClientRect();

  if (item.top < bounds.top || item.bottom > bounds.bottom) {
    // Keep the summary in view even when its list is taller than the menu.
    scroller.scrollTop +=
      item.top - bounds.top - Math.max(8, (bounds.height - item.height) / 2);
  }
}

function PageLinks({
  current,
  active,
}: {
  current: string;
  active: ReturnType<typeof createRef<HTMLAnchorElement>>;
}) {
  const { mode, sheet } = useSidebar();
  const navigation = useRef<HTMLElement>(null);

  useEffect(() => {
    const link = active.current;

    if (!link) return;

    const group = link.closest("details");

    if (group) group.open = true;

    revealInSidebar(link);
  }, [current, active]);

  useEffect(() => {
    const menu = navigation.current;
    const sidebar = menu?.closest('[data-sidebar="sidebar"]');
    const Resize = menu?.ownerDocument.defaultView?.ResizeObserver;

    if (!menu || !sidebar || !Resize) return undefined;

    const observer = new Resize(() => {
      const focused = menu.querySelector(":focus");

      if (focused) {
        revealInSidebar(focused);

        return;
      }

      const link = active.current;

      if (link && !link.closest("details:not([open])")) revealInSidebar(link);
    });

    observer.observe(sidebar);

    return () => observer.disconnect();
  }, [active]);

  function links(pages: ReadonlyArray<Page>) {
    return (
      <SidebarMenu>
        {Arr.map(pages, ({ slug, title }) => (
          <SidebarMenuItem key={slug}>
            <SidebarMenuButton
              render={
                <Link to={pagePath(slug)} reloadDocument={mode === "static"} />
              }
              ref={current === slug ? active : undefined}
              isActive={current === slug}
              onClick={mode === "mobile" ? () => sheet.close() : undefined}
            >
              {slug === "" && <BookOpen size={16} aria-hidden="true" />}
              {slug === "how-to/workspace" && (
                <Terminal size={16} aria-hidden="true" />
              )}
              {title}
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    );
  }

  function disclosure(label: string, pages: ReadonlyArray<Page>) {
    const expanded = Arr.some(pages, (page) => page.slug === current);

    return (
      <details
        key={label}
        open={expanded}
        onToggle={({ currentTarget }) => {
          if (!currentTarget.open) return;

          // Route changes already reveal the selected link inside its group.
          if (!expanded || currentTarget.querySelector("summary:focus")) {
            revealInSidebar(currentTarget);
          }
        }}
      >
        <summary>
          <SidebarGroupLabel className="max-[60rem]:min-h-[44px] pointer-coarse:min-h-[44px]">
            {label}
            <ChevronRight
              size={16}
              className="ml-auto text-muted-foreground"
              aria-hidden="true"
            />
          </SidebarGroupLabel>
        </summary>
        {links(pages)}
      </details>
    );
  }

  return (
    <SidebarContent ref={navigation} label="Documentation">
      {Arr.map(sections, ([section, pages]) => {
        if (section === "API reference") {
          return (
            <SidebarGroup key={section} className="mt-auto pt-5">
              <SidebarGroupLabel className="min-h-7.5 text-meta text-muted-foreground">
                {section}
              </SidebarGroupLabel>
              {Arr.map(packages, ([label, modules]) =>
                disclosure(label, modules),
              )}
            </SidebarGroup>
          );
        }

        return (
          <SidebarGroup key={section}>
            {section === "Overview" ? links(pages) : disclosure(section, pages)}
          </SidebarGroup>
        );
      })}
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
      initialFocus={current === "reference" ? undefined : active}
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
            aria-current={current === "reference" ? "page" : undefined}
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
