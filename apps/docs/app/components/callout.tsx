import { Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "./atoms/alert";

export function Callout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const Icon = title === "Gotchas" ? TriangleAlert : Info;

  return (
    <Alert aria-label={title} className="block bg-card p-0">
      <AlertTitle className="flex items-center gap-2 border-b-2 border-border bg-main px-4 py-2 text-main-foreground">
        <Icon size={18} className="shrink-0" aria-hidden="true" />
        {title}
      </AlertTitle>
      <AlertDescription className="px-4 py-3">{children}</AlertDescription>
    </Alert>
  );
}
