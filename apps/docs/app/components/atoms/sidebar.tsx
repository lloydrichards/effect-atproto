import { useRender } from "@base-ui/react/use-render";
import { Menu, PanelLeft, X } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { cn } from "~/lib/utils";
import { Button } from "./button";
import { ScrollArea } from "./scroll-area";
import {
  createSheetHandle,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "./sheet";
import { Tooltip } from "./tooltip";

interface SidebarState {
  open: boolean;
  isMobile: boolean;
  toggleSidebar: () => void;
  sheet: ReturnType<typeof createSheetHandle>;
}

const SidebarContext = createContext<SidebarState>({
  open: true,
  isMobile: false,
  toggleSidebar: () => undefined,
  sheet: createSheetHandle(),
});

export function useSidebar() {
  return useContext(SidebarContext);
}

export function SidebarProvider({ children }: { children: ReactNode }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  const [isMobile, setMobile] = useState(false);
  const [sheet] = useState(createSheetHandle);

  useEffect(() => {
    const media =
      wrapper.current?.ownerDocument.defaultView?.matchMedia("(width < 60rem)");

    if (!media) return undefined;

    function syncLayout() {
      setMobile(media?.matches ?? false);
    }

    syncLayout();
    media.addEventListener("change", syncLayout);

    return () => media.removeEventListener("change", syncLayout);
  }, []);

  function toggleSidebar() {
    setOpen((visible) => !visible);
  }

  return (
    <SidebarContext.Provider value={{ open, isMobile, toggleSidebar, sheet }}>
      <div
        ref={wrapper}
        data-slot="sidebar-wrapper"
        data-state={open ? "expanded" : "collapsed"}
        className="flex min-h-svh items-start"
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

export function Sidebar({
  children,
  label,
  description,
}: {
  children: ReactNode;
  label: string;
  description: string;
}) {
  const { isMobile, open, sheet } = useSidebar();

  if (isMobile) {
    return (
      <Sheet handle={sheet}>
        <SheetContent side="left" className="bg-sidebar">
          <SheetTitle className="sr-only">{label}</SheetTitle>
          <SheetDescription className="sr-only">{description}</SheetDescription>
          {children}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside
      id="docs-menu"
      data-slot="sidebar"
      hidden={!open}
      className="sticky top-0 h-dvh w-[17.5rem] shrink-0 flex-col border-r-2 border-border bg-sidebar flex max-[60rem]:hidden"
    >
      {open && children}
    </aside>
  );
}

export function SidebarTrigger() {
  const { isMobile, open, toggleSidebar, sheet } = useSidebar();

  if (isMobile) {
    return (
      <SheetTrigger
        handle={sheet}
        data-slot="sidebar-trigger"
        render={<Button variant="ghost" size="icon" />}
        aria-label="Browse documentation"
      >
        <Menu size={21} />
      </SheetTrigger>
    );
  }

  return (
    <Tooltip label={open ? "Hide sidebar" : "Show sidebar"}>
      <Button
        data-slot="sidebar-trigger"
        variant="ghost"
        size="icon"
        aria-controls="docs-menu"
        aria-expanded={open}
        aria-label="Toggle sidebar"
        onClick={toggleSidebar}
      >
        <PanelLeft size={19} />
      </Button>
    </Tooltip>
  );
}

export function SidebarHeader({ children }: { children: ReactNode }) {
  const { isMobile } = useSidebar();

  return (
    <div
      data-slot="sidebar-header"
      className="flex min-h-16 items-center justify-between gap-2 border-b-2 border-border px-5"
    >
      {children}
      {isMobile && (
        <SheetClose
          aria-label="Close documentation"
          render={<Button variant="ghost" size="icon" />}
        >
          <X size={20} />
        </SheetClose>
      )}
    </div>
  );
}

export function SidebarFooter({ children }: { children: ReactNode }) {
  return (
    <footer
      data-slot="sidebar-footer"
      className="flex min-h-14 flex-wrap items-center justify-between gap-x-2 border-t-2 border-border px-5 font-semibold max-[60rem]:px-3"
    >
      {children}
    </footer>
  );
}

export function SidebarContent({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <ScrollArea className="min-h-0 flex-1" label={label}>
      <nav
        aria-label={label}
        data-slot="sidebar-content"
        className="flex flex-col gap-5 px-3 py-4"
      >
        {children}
      </nav>
    </ScrollArea>
  );
}

export function SidebarGroup(props: ComponentProps<"section">) {
  return <section data-slot="sidebar-group" {...props} />;
}

export function SidebarGroupLabel({
  className,
  ...props
}: ComponentProps<"h2">) {
  return (
    <h2
      data-slot="sidebar-group-label"
      className={cn(
        "mb-1 px-3 text-xs font-extrabold tracking-[.055em] text-muted-foreground uppercase",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenu(props: ComponentProps<"ul">) {
  return <ul data-slot="sidebar-menu" {...props} />;
}

export function SidebarMenuItem(props: ComponentProps<"li">) {
  return <li data-slot="sidebar-menu-item" {...props} />;
}

export function SidebarMenuButton({
  render,
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<"a"> & { isActive?: boolean }) {
  return useRender({
    defaultTagName: "a",
    render,
    state: { slot: "sidebar-menu-button", active: isActive },
    props: {
      "aria-current": isActive ? "page" : undefined,
      className: cn(
        "flex min-h-[2.125rem] w-full scroll-my-2 items-center gap-2 border-2 border-transparent px-2.5 py-[.35rem] text-sm leading-[1.35] font-medium wrap-anywhere hover:border-current hover:bg-card max-[60rem]:min-h-[44px] [&_svg]:shrink-0",
        isActive &&
          "border-ink bg-marker font-bold text-ink hover:bg-marker forced-colors:underline",
        className,
      ),
      ...props,
    },
  });
}
