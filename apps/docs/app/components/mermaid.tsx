import { lazy, Suspense, useEffect, useState } from "react";
import type { MermaidProps } from "mdx-mermaid/lib/Mermaid";

const loadMermaid = () => import("mdx-mermaid/lib/Mermaid");

const Chart = lazy(() =>
  loadMermaid().then((module) => ({
    default: module.Mermaid,
  })),
);

const config: NonNullable<MermaidProps["config"]> = {
  theme: { light: "neutral", dark: "neutral" },
  mermaid: { securityLevel: "strict" },
};

export function Mermaid({ chart }: MermaidProps) {
  const [ready, setReady] = useState(false);
  const source = <pre>{chart}</pre>;

  useEffect(() => setReady(true), []);

  return (
    <figure>
      <div
        className="diagram"
        role="region"
        aria-label="Sequence diagram"
        tabIndex={0}
      >
        {ready ? (
          <Suspense fallback={source}>
            <Chart chart={chart} config={config} />
          </Suspense>
        ) : (
          source
        )}
      </div>
      <figcaption className="diagram-hint">
        Scroll horizontally to follow the sequence.
      </figcaption>
    </figure>
  );
}
