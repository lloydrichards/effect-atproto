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
  props: ComponentProps<"pre"> & {
    "data-language"?: string;
    "data-title"?: string;
    "data-signature-lines"?: string;
  },
) {
  const ref = useRef<HTMLPreElement>(null);
  const lines = props["data-signature-lines"];
  const copy = <CopyButton text={() => ref.current?.innerText ?? ""} />;
  const code = <pre {...props} tabIndex={0} ref={ref} />;

  if (lines) {
    return (
      <details className="code-block relative">
        <summary className="min-h-[44px] bg-paper py-2.5 pr-[56px] pl-[16px] font-semibold hover:underline hover:underline-offset-4">
          Signature ({lines} lines)
        </summary>
        <div className="absolute top-0 right-[6px] bg-paper">{copy}</div>
        <div className="border-t-2 border-border">{code}</div>
      </details>
    );
  }

  return (
    <div className="code-block">
      <div className="code-header">
        {props["data-title"] ? (
          <span className="py-2 pr-2 text-pretty">{props["data-title"]}</span>
        ) : (
          (props["data-language"] ?? "Code")
        )}
        {copy}
      </div>
      {code}
    </div>
  );
}
