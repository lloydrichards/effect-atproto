import { Info } from "lucide-react";
import type { ReactNode } from "react";

export function Callout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <aside className="callout" aria-label={title}>
      <strong className="flex items-center gap-2">
        <Info size={18} />
        {title}
      </strong>
      {children}
    </aside>
  );
}
