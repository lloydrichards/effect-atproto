import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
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
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./sheet";
import { Tooltip } from "./tooltip";

interface SidebarState {
  open: boolean;
  mode: "static" | "mobile" | "desktop";
  toggleSidebar: () => void;
  sheet: ReturnType<typeof createSheetHandle>;
}

const SidebarContext = createContext<SidebarState>({
  open: true,
  mode: "static",
  toggleSidebar: () => undefined,
  sheet: createSheetHandle(),
});

export function useSidebar() {
  return useContext(SidebarContext);
}

export function SidebarProvider({
  children,
  defaultOpen = true,
  className,
  ...props
}: Omit<ComponentProps<"div">, "ref"> & { defaultOpen?: boolean }) {
  const breakpoint = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  // Until the first measurement, the prerendered menu works as a native popover.
  const [mode, setMode] = useState<SidebarState["mode"]>("static");
  const [sheet] = useState(createSheetHandle);

  useEffect(() => {
    const marker = breakpoint.current;
    const Resize = marker?.ownerDocument.defaultView?.ResizeObserver;

    if (!marker || !Resize) return undefined;

    // Match the toolbar's container query, including text-only zoom. If the
    // reader opened the native menu during startup, wait for it to close.
    const measure = () => {
      const menu = marker.ownerDocument.getElementById("docs-menu");

      if (menu?.popover && menu.matches(":popover-open")) {
        menu.addEventListener("toggle", measure, { once: true });

        return;
      }

      setMode(marker.offsetWidth > 0 ? "mobile" : "desktop");
    };

    const observer = new Resize(measure);
    observer.observe(marker);

    return () => {
      observer.disconnect();
      marker.ownerDocument
        .getElementById("docs-menu")
        ?.removeEventListener("toggle", measure);
    };
  }, []);

  function toggleSidebar() {
    setOpen((visible) => !visible);
  }

  return (
    <SidebarContext.Provider value={{ open, mode, toggleSidebar, sheet }}>
      <div
        data-slot="sidebar-wrapper"
        data-state={open ? "expanded" : "collapsed"}
        className={cn(
          "group/sidebar-wrapper flex min-h-svh w-full items-start",
          className,
        )}
        {...props}
      >
        <span
          ref={breakpoint}
          data-slot="sidebar-breakpoint"
          aria-hidden="true"
        />
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

export function Sidebar({
  children,
  label,
  description,
  initialFocus,
  className,
}: {
  children: ReactNode;
  className?: string;
  label: string;
  description: string;
  initialFocus?: ComponentProps<typeof SheetContent>["initialFocus"];
}) {
  const { mode, open, sheet } = useSidebar();

  if (mode === "mobile") {
    return (
      <Sheet handle={sheet}>
        <SheetContent
          initialFocus={initialFocus}
          data-sidebar="sidebar"
          data-mobile="true"
          side="left"
          showCloseButton={false}
          className={cn("gap-0 bg-secondary-background", className)}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{label}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>
          {children}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside
      id="docs-menu"
      popover={mode === "static" ? "auto" : undefined}
      data-slot="sidebar"
      data-sidebar="sidebar"
      data-state={open ? "expanded" : "collapsed"}
      hidden={!open}
      className={cn(
        "sticky top-0 flex h-dvh w-[17.5rem] shrink-0 flex-col border-r-2 border-border bg-secondary-background text-foreground",
        className,
      )}
    >
      {open && children}
    </aside>
  );
}

export function SidebarTrigger() {
  const { mode, open, toggleSidebar, sheet } = useSidebar();

  if (mode !== "desktop") {
    // Keep the trigger mounted so Escape can return focus across hydration.
    const native =
      mode === "static"
        ? {
            popoverTarget: "docs-menu",
            "aria-haspopup": undefined,
            "aria-expanded": undefined,
          }
        : {};

    return (
      <SheetTrigger
        handle={sheet}
        data-slot="sidebar-trigger"
        data-sidebar="trigger"
        render={<Button size="icon" />}
        aria-label="Browse documentation"
        {...native}
      >
        <Menu size={21} />
      </SheetTrigger>
    );
  }

  return (
    <Tooltip label={open ? "Hide sidebar" : "Show sidebar"}>
      <Button
        data-slot="sidebar-trigger"
        data-sidebar="trigger"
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

export function SidebarInset({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-inset"
      className={cn("relative min-w-0 flex-1", className)}
      {...props}
    />
  );
}

export function SidebarHeader({
  children,
  className,
  ...props
}: ComponentProps<"div">) {
  const { mode } = useSidebar();

  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn(
        "flex min-h-16 items-center justify-between gap-2 border-b-2 border-border px-5",
        className,
      )}
      {...props}
    >
      {children}
      {mode === "static" && (
        <Button
          variant="ghost"
          size="icon"
          popoverTarget="docs-menu"
          popoverTargetAction="hide"
          aria-label="Close documentation"
        >
          <X size={20} />
        </Button>
      )}
      {mode === "mobile" && (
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

export function SidebarFooter({
  className,
  ...props
}: ComponentProps<"footer">) {
  return (
    <footer
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn(
        "flex min-h-14 flex-wrap items-center justify-between gap-x-2 border-t-2 border-border px-5 font-heading max-[60rem]:px-3",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarContent({
  children,
  label,
  ref,
}: {
  children: ReactNode;
  label: string;
  ref?: ComponentProps<"nav">["ref"];
}) {
  return (
    <ScrollArea className="min-h-0 flex-1" label={label}>
      <nav
        ref={ref}
        aria-label={label}
        data-slot="sidebar-content"
        data-sidebar="content"
        className="flex min-h-full min-w-0 flex-col gap-1 py-3"
      >
        {children}
      </nav>
    </ScrollArea>
  );
}

export function SidebarGroup({
  className,
  ...props
}: ComponentProps<"section">) {
  return (
    <section
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn(
        "relative flex w-full min-w-0 shrink-0 flex-col px-[12px]",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarGroupLabel({
  className,
  ...props
}: ComponentProps<"h2">) {
  return (
    <h2
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cn(
        "flex min-h-9 shrink-0 items-center gap-2 rounded-base px-2.5 text-sm font-semibold wrap-anywhere text-foreground [&>svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenu({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
      {...props}
    />
  );
}

export function SidebarMenuItem({ className, ...props }: ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative font-base", className)}
      {...props}
    />
  );
}

const sidebarMenuButtonVariants = cva(
  "peer/menu-button flex w-full scroll-my-2 items-center gap-2 rounded-base border-2 border-transparent px-2 py-1 text-left leading-[1.35] text-pretty wrap-anywhere hover:bg-paper data-active:border-main-foreground data-active:bg-main data-active:font-[650] data-active:text-main-foreground forced-colors:data-active:underline [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      size: {
        default:
          "min-h-9 text-sm max-[60rem]:min-h-[44px] pointer-coarse:min-h-[44px]",
        sm: "min-h-7 text-xs max-[60rem]:min-h-[44px]",
        lg: "min-h-12 text-sm",
      },
    },
    defaultVariants: { size: "default" },
  },
);

export function SidebarMenuButton({
  render,
  isActive = false,
  size = "default",
  className,
  ...props
}: useRender.ComponentProps<"a"> &
  VariantProps<typeof sidebarMenuButtonVariants> & { isActive?: boolean }) {
  return useRender({
    defaultTagName: "a",
    render,
    state: {
      slot: "sidebar-menu-button",
      sidebar: "menu-button",
      size,
      active: isActive,
    },
    props: {
      "aria-current": isActive ? "page" : undefined,
      className: cn(sidebarMenuButtonVariants({ size }), className),
      ...props,
    },
  });
}
