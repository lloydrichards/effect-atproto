import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { MermaidProps } from "mdx-mermaid/lib/Mermaid";
import "./mermaid.css";

const loadMermaid = () => import("mdx-mermaid/lib/Mermaid");

const Chart = lazy(() =>
  loadMermaid().then((module) => ({
    default: module.Mermaid,
  })),
);

const config: NonNullable<MermaidProps["config"]> = {
  // The SVG inherits the page palette, so switching themes keeps the scroll position.
  mermaid: {
    theme: "base",
    securityLevel: "strict",
    themeVariables: {
      actorBkg: "var(--color-card)",
      actorBorder: "var(--color-border)",
      actorTextColor: "var(--color-foreground)",
      actorLineColor: "var(--color-muted-foreground)",
      signalColor: "var(--color-primary)",
      signalTextColor: "var(--color-foreground)",
    },
    sequence: {
      actorFontFamily: "Inter Variable, sans-serif",
      actorFontWeight: 700,
      messageFontFamily: "Inter Variable, sans-serif",
      width: 120,
      height: 52,
      actorMargin: 40,
    },
  },
};

export function Mermaid({ chart }: MermaidProps) {
  const region = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const source = <pre>{chart}</pre>;

  useEffect(() => {
    const target = region.current;
    const Observer = target?.ownerDocument.defaultView?.IntersectionObserver;

    if (!target || !Observer) {
      setReady(true);

      return undefined;
    }

    const observer = new Observer(
      ([entry]) => {
        if (!entry?.isIntersecting) return;

        observer.disconnect();
        setReady(true);
      },
      // Wait until there is room to read the first row of actors.
      { rootMargin: "0px 0px -80px" },
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, []);

  return (
    <figure className="diagram-figure">
      <div
        ref={region}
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
