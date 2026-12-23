import type { ReactNode } from "react";
import { Link } from "react-router";
import { CodeBlock } from "./code-block";

export function CodeExample({
  file,
  source,
}: {
  file: string;
  source: string;
}) {
  return (
    <CodeBlock data-language={file}>
      <code>{source}</code>
    </CodeBlock>
  );
}

export function Terminal({ children }: { children: ReactNode }) {
  return (
    <figure className="terminal">
      <figcaption>Terminal output</figcaption>
      <pre tabIndex={0}>{children}</pre>
    </figure>
  );
}

export function ApiLink({
  module,
  anchor,
  children,
}: {
  module: string;
  anchor: string;
  children: ReactNode;
}) {
  return (
    <Link to={`/docs/reference/${module}#${anchor}`}>
      <code>{children}</code>
    </Link>
  );
}
