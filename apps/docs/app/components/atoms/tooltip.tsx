import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import {
  useId,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "~/lib/utils";

function TooltipProvider({
  delay = 0,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider delay={delay} {...props} />;
}

type TooltipProps =
  | ComponentProps<typeof TooltipPrimitive.Root>
  | { children: ReactElement; label: ReactNode };

function Tooltip(props: TooltipProps) {
  const id = useId();

  if (!("label" in props)) return <TooltipPrimitive.Root {...props} />;

  return (
    <TooltipPrimitive.Root>
      <TooltipTrigger aria-describedby={id} render={props.children} />
      <TooltipContent id={id}>{props.label}</TooltipContent>
    </TooltipPrimitive.Root>
  );
}

function TooltipTrigger(
  props: ComponentProps<typeof TooltipPrimitive.Trigger>,
) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  side = "top",
  sideOffset = 8,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: Omit<ComponentProps<typeof TooltipPrimitive.Popup>, "className"> &
  Pick<ComponentProps<"div">, "className"> &
  Pick<
    ComponentProps<typeof TooltipPrimitive.Positioner>,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          role="tooltip"
          className={cn(
            "max-w-[min(24rem,var(--available-width))] wrap-anywhere rounded-base shadow-shadow border-2 border-border bg-secondary-background px-3 py-1.5 text-sm font-base text-foreground origin-(--transform-origin) motion-safe:data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-safe:data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2",
            className,
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
