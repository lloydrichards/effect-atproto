import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "min-h-12 w-full min-w-0 rounded-none border-2 border-border bg-card px-3 py-2 text-base text-foreground shadow-button placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-65",
        className,
      )}
      {...props}
    />
  );
}
