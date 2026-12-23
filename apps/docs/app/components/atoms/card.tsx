import { useRender } from "@base-ui/react/use-render";
import { cn } from "~/lib/utils";

export function Card({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    render,
    props: {
      "data-slot": "card",
      className: cn("ds-panel", className),
      ...props,
    },
  });
}
