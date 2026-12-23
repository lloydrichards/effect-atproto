import { Tooltip } from "~/components/atoms/tooltip";
import { Button } from "~/components/atoms/button";
import { Check, Copy } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";

export function CopyButton({ text }: { text: () => string }) {
  const [status, setStatus] = useState("Copy");

  function copy(button: HTMLButtonElement) {
    const host = button.ownerDocument.defaultView;

    if (!host?.navigator.clipboard) {
      setStatus("Copy failed");

      return;
    }

    void host.navigator.clipboard.writeText(text()).then(
      () => setStatus("Copied"),
      () => setStatus("Copy failed"),
    );
  }

  return (
    <Tooltip label={status}>
      <Button
        variant="ghost"
        size="icon"
        className={status === "Copy failed" ? "w-auto gap-2 px-2" : undefined}
        onClick={(event) => copy(event.currentTarget)}
        onBlur={() => setStatus("Copy")}
        aria-label={status}
      >
        {status === "Copied" ? <Check size={17} /> : <Copy size={17} />}
        <span
          className={status === "Copy failed" ? "" : "sr-only"}
          aria-live="polite"
        >
          {status}
        </span>
      </Button>
    </Tooltip>
  );
}

export function CodeBlock(
  props: ComponentProps<"pre"> & { "data-language"?: string },
) {
  const ref = useRef<HTMLPreElement>(null);

  return (
    <div className="code-block">
      <div className="code-header">
        {props["data-language"] ?? "Code"}
        <CopyButton text={() => ref.current?.innerText ?? ""} />
      </div>
      <pre {...props} tabIndex={0} ref={ref} />
    </div>
  );
}
