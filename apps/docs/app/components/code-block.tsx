import { Tooltip } from "~/components/atoms/tooltip";
import { Button } from "~/components/atoms/button";
import { Check, Copy, CopyX, FileCode, Terminal } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";

const copyIcons = { Copy, Copied: Check, "Copy failed": CopyX };

export function CopyButton({ text }: { text: () => string }) {
  const [status, setStatus] = useState<keyof typeof copyIcons>("Copy");
  const feedback = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (status === "Copy failed")
      feedback.current?.scrollIntoView({ block: "nearest" });
  }, [status]);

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

  const Icon = copyIcons[status];

  return (
    <>
      <Tooltip label={status}>
        <Button
          variant="ghost"
          size="icon"
          className="code-copy"
          data-copied={status === "Copied" || undefined}
          onClick={(event) => copy(event.currentTarget)}
          onBlur={() => setStatus("Copy")}
          aria-label={status}
        >
          <Icon size={17} aria-hidden="true" />
        </Button>
      </Tooltip>
      <span
        ref={feedback}
        className={status === "Copy failed" ? "code-copy-failure" : "sr-only"}
        aria-live="polite"
      >
        {status === "Copy" ? "" : status}
      </span>
    </>
  );
}

function languageLabel(language?: string) {
  switch (language) {
    case "ts":
      return "TypeScript";
    case "sh":
      return "Shell";
    case "http":
      return "HTTP";
    case "json":
      return "JSON";
    default:
      return language ?? "Code";
  }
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
  const language = props["data-language"];
  const title = props["data-title"];
  const copy = <CopyButton text={() => ref.current?.textContent ?? ""} />;
  const code = <pre {...props} ref={ref} />;

  if (lines) {
    return (
      <details className="code-block relative">
        <summary className="min-h-[44px] py-2.5 pr-[56px] pl-[16px] font-semibold hover:underline hover:underline-offset-4">
          Signature ({lines} lines)
        </summary>
        {copy}
        <div className="border-t-2 border-border">{code}</div>
      </details>
    );
  }

  return (
    <div className="code-block">
      <div className="code-header">
        {language === "sh" ? (
          <Terminal size={18} aria-hidden="true" />
        ) : (
          <FileCode size={18} aria-hidden="true" />
        )}
        {title ? (
          <span className="text-pretty">{title}</span>
        ) : (
          languageLabel(language)
        )}
        {copy}
      </div>
      {code}
    </div>
  );
}
