import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "ds-input flex min-h-12 text-base font-base selection:bg-main selection:text-main-foreground file:border-0 file:bg-transparent file:text-sm file:font-heading placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-65",
        className,
      )}
      {...props}
    />
  );
}
