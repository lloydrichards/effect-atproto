import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-base text-sm font-heading disabled:cursor-not-allowed disabled:opacity-65 data-disabled:cursor-not-allowed data-disabled:opacity-65 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "ds-button ds-button-primary",
        neutral: "ds-button ds-button-neutral",
        noShadow: "border-2 border-border bg-main text-main-foreground",
        reverse:
          "border-2 border-border bg-main text-main-foreground motion-safe:transition-[translate,box-shadow] enabled:hover:shadow-shadow motion-safe:enabled:hover:translate-x-reverseBoxShadowX motion-safe:enabled:hover:translate-y-reverseBoxShadowY",
        outline: "border-2 border-border enabled:hover:bg-paper",
        ghost: "enabled:hover:bg-primary/10",
      },
      size: {
        default: "min-h-[44px] px-4 py-2",
        xs: "min-h-8 gap-1.5 px-2.5 text-xs [&_svg]:size-3.5",
        sm: "min-h-9 px-3",
        lg: "min-h-12 px-8",
        icon: "size-[44px] p-0",
        "icon-xs": "size-8 min-h-8 p-0 [&_svg]:size-3.5",
        "icon-sm": "size-9 min-h-9 p-0",
        "icon-lg": "size-12 p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonProps = Omit<ComponentProps<typeof ButtonPrimitive>, "className"> &
  VariantProps<typeof buttonVariants> &
  Pick<ComponentProps<"button">, "className">;

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <ButtonPrimitive
      type="button"
      data-slot="button"
      data-variant={variant ?? "default"}
      data-size={size ?? "default"}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
