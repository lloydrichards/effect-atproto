import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export const createSheetHandle = SheetPrimitive.createHandle;
export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;
export const SheetTitle = SheetPrimitive.Title;
export const SheetDescription = SheetPrimitive.Description;

export function SheetContent({
  className,
  children,
  side = "right",
  ...props
}: Omit<ComponentProps<typeof SheetPrimitive.Popup>, "className"> & {
  className?: string;
  side?: "left" | "right";
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Backdrop
        data-slot="sheet-overlay"
        className="fixed inset-0 z-40 bg-ink/50 transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none"
      />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          "fixed inset-y-0 z-50 flex h-dvh w-[min(20rem,90vw)] flex-col border-border bg-card text-foreground transition-transform duration-200 ease-out motion-reduce:transition-none",
          side === "left"
            ? "left-0 border-r-2 data-starting-style:-translate-x-full data-ending-style:-translate-x-full"
            : "right-0 border-l-2 data-starting-style:translate-x-full data-ending-style:translate-x-full",
          className,
        )}
        {...props}
      >
        {children}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  );
}
