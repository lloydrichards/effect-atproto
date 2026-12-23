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
        "isolate grid min-w-0 grid-cols-1 items-center [&>*]:col-start-1 [&>*]:row-start-1",
        className,
      )}
      {...props}
    />
  );
}

export function InputGroupAddon({
  className,
  ...props
}: ComponentProps<"span">) {
  return (
    <span
      data-slot="input-group-addon"
      className={cn(
        "pointer-events-none z-1 ms-3.5 justify-self-start",
        className,
      )}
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
      className={cn("ps-11 pe-14", className)}
      {...props}
    />
  );
}

export function InputGroupButton({
  className,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="input-group-button"
      variant="ghost"
      size="icon"
      className={cn("me-1 justify-self-end", className)}
      {...props}
    />
  );
}
