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

export function SidebarProvider({
  children,
  defaultOpen = true,
  className,
  ...props
}: Omit<ComponentProps<"div">, "ref"> & { defaultOpen?: boolean }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(defaultOpen);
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
        className={cn(
          "group/sidebar-wrapper flex min-h-svh w-full items-start",
          className,
        )}
        {...props}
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
  className,
}: {
  children: ReactNode;
  className?: string;
  label: string;
  description: string;
}) {
  const { isMobile, open, sheet } = useSidebar();

  if (isMobile) {
    return (
      <Sheet handle={sheet}>
        <SheetContent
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
      data-slot="sidebar"
      data-sidebar="sidebar"
      data-state={open ? "expanded" : "collapsed"}
      hidden={!open}
      className={cn(
        "sticky top-0 flex h-dvh w-[17.5rem] shrink-0 flex-col border-r-2 border-border bg-secondary-background text-foreground max-[60rem]:hidden",
        className,
      )}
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
        data-sidebar="trigger"
        render={<Button variant="noShadow" size="icon" />}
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
        data-sidebar="trigger"
        variant="noShadow"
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
  const { isMobile } = useSidebar();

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
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <ScrollArea className="min-h-0 flex-1" label={label}>
      <nav
        aria-label={label}
        data-slot="sidebar-content"
        data-sidebar="content"
        className="flex min-w-0 flex-col"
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
        "relative flex w-full min-w-0 flex-col border-b-2 border-border px-3 py-2 last:border-b-0",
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
        "flex min-h-8 shrink-0 items-center rounded-base px-2 text-sm font-heading text-foreground",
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
  "peer/menu-button flex w-full scroll-my-2 items-center gap-2 rounded-base border-2 border-transparent px-2 py-1 text-left leading-[1.35] wrap-anywhere hover:border-main-foreground hover:bg-main hover:text-main-foreground focus-visible:border-main-foreground focus-visible:bg-main focus-visible:text-main-foreground data-active:border-main-foreground data-active:bg-main data-active:font-heading data-active:text-main-foreground forced-colors:data-active:underline [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      size: {
        default: "min-h-8 text-sm max-[60rem]:min-h-[44px]",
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
