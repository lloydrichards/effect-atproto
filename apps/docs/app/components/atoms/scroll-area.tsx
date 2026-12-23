import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export function ScrollArea({
  children,
  className,
  label,
  ...props
}: Omit<ComponentProps<typeof ScrollAreaPrimitive.Root>, "className"> & {
  className?: string;
  label: string;
}) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative overflow-hidden", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        className="size-full overscroll-contain font-base"
        role="region"
        aria-label={label}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollBar orientation="horizontal" />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

export function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: Omit<ComponentProps<typeof ScrollAreaPrimitive.Scrollbar>, "className"> & {
  className?: string;
}) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        "flex touch-none border-transparent p-px select-none opacity-0 transition-opacity data-hovering:opacity-100 data-scrolling:opacity-100 motion-reduce:transition-none",
        orientation === "vertical"
          ? "h-full w-2.5 border-l"
          : "h-2.5 flex-col border-t",
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-base bg-border"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
}
