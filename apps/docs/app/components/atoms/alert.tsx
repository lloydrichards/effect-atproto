import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

const alertVariants = cva(
  "relative w-full rounded-base border-2 border-border px-4 py-3 text-base grid grid-cols-[auto_minmax(0,1fr)] has-[>svg]:gap-x-3 gap-y-1 items-start [&>svg]:size-5 [&>svg]:mt-1 [&>svg]:text-current shadow-shadow",
  {
    variants: {
      variant: {
        default: "bg-paper text-foreground",
        destructive: "bg-ink text-white",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Alert({
  className,
  variant,
  ...props
}: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      role="note"
      data-slot="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: ComponentProps<"strong">) {
  return (
    <strong
      data-slot="alert-title"
      className={cn("col-start-2 font-heading tracking-tight", className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 space-y-2 text-pretty font-base [&_p]:leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription };
