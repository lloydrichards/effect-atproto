import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";
import { Button } from "./button";
import { Input } from "./input";

export function InputGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="group"
      data-slot="input-group"
      className={cn(
        "group/input-group flex min-h-12 w-full min-w-0 items-center rounded-base border-2 border-border bg-secondary-background shadow-shadow",
        "has-[input:disabled]:opacity-65 has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-3 has-[input:focus-visible]:outline-ring",
        "has-[[data-align=block-start]]:flex-col has-[[data-align=block-end]]:flex-col",
        className,
      )}
      {...props}
    />
  );
}

const inputGroupAddonVariants = cva(
  "flex shrink-0 cursor-text items-center justify-center gap-2 text-sm font-base text-foreground select-none",
  {
    variants: {
      align: {
        "inline-start": "order-first ps-3 has-[>button]:ps-0",
        "inline-end": "order-last pe-3 has-[>button]:pe-0",
        "block-start": "order-first w-full justify-start px-3 pt-2",
        "block-end": "order-last w-full justify-start px-3 pb-2",
      },
    },
  },
);

export function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      onClick={(event) => {
        if (event.currentTarget.querySelector("button, a")) return;

        event.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
      {...props}
    />
  );
}

export function InputGroupInput({
  className,
  ...props
}: ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        "min-h-[44px] flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:outline-none disabled:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

export function InputGroupButton({
  className,
  size = "icon",
  variant = "ghost",
  ...props
}: ComponentProps<typeof Button>) {
  const solid = variant !== "ghost";

  return (
    <Button
      data-slot="input-group-button"
      data-solid={solid || undefined}
      variant={
        variant === "reverse" || variant === "default" ? "noShadow" : variant
      }
      size={size}
      className={cn(
        "translate-none shadow-none focus-visible:-outline-offset-3",
        solid &&
          "in-data-[align=inline-start]:border-0 in-data-[align=inline-start]:border-e-2 in-data-[align=inline-end]:border-0 in-data-[align=inline-end]:border-s-2",
        className,
      )}
      {...props}
    />
  );
}

export function InputGroupText({
  className,
  ...props
}: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "flex items-center gap-2 text-sm font-base text-foreground [&_svg]:pointer-events-none",
        className,
      )}
      {...props}
    />
  );
}
