import { CornerDownRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

export function Terminal({ children }: { children: ReactNode }) {
  return (
    <figure className="terminal">
      <figcaption>
        <CornerDownRight size={18} aria-hidden="true" />
        Terminal output
      </figcaption>
      <pre>{children}</pre>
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
