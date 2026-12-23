import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export function Alert({ className, ...props }: ComponentProps<"aside">) {
  return (
    <aside
      data-slot="alert"
      className={cn(
        "grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 border-2 border-border bg-paper px-5 py-4 text-base text-foreground [&>svg]:mt-1",
        className,
      )}
      {...props}
    />
  );
}

export function AlertTitle(props: ComponentProps<"strong">) {
  return <strong data-slot="alert-title" className="col-start-2" {...props} />;
}

export function AlertDescription(props: ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className="col-start-2 space-y-2 text-pretty"
      {...props}
    />
  );
}
