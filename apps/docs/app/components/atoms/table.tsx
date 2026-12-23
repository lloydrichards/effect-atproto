import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div
      className="w-full overflow-auto"
      role="region"
      aria-label="Table"
      tabIndex={0}
    >
      <table
        data-slot="table"
        className={cn(
          "w-full border-2 border-border text-left text-base [&_td]:border [&_td]:p-2.5 [&_th]:border [&_th]:bg-paper [&_th]:p-2.5",
          className,
        )}
        {...props}
      />
    </div>
  );
}
