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
    fontFamily: "Inter Variable, sans-serif",
    htmlLabels: false,
    look: "classic",
    flowchart: {
      minNodeWidth: 0,
      padding: 8,
    },
    themeVariables: {
      actorBkg: "var(--color-card)",
      actorBorder: "var(--color-border)",
      actorTextColor: "var(--color-foreground)",
      actorLineColor: "var(--color-muted-foreground)",
      signalColor: "var(--color-primary)",
      signalTextColor: "var(--color-foreground)",
      noteBkgColor: "var(--color-lavender)",
      noteBorderColor: "var(--color-border)",
      noteTextColor: "var(--color-ink)",
    },
    sequence: {
      actorFontFamily: "Inter Variable, sans-serif",
      actorFontWeight: 700,
      messageFontFamily: "Inter Variable, sans-serif",
      noteFontFamily: "Inter Variable, sans-serif",
      noteFontWeight: 700,
      diagramMarginX: 8,
      width: 92,
      height: 44,
      actorMargin: 22,
      wrapPadding: 6,
      mirrorActors: false,
    },
  },
};

export function Mermaid({ chart }: MermaidProps) {
  const flowchart = /^\s*flowchart\b/u.test(chart);
  const description = /^\s*accDescr:[ \t]*(.+)$/mu.exec(chart)?.[1];
  const region = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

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
      // Wait until there is room to read the top of the diagram.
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
        data-flowchart={flowchart || undefined}
        role="region"
        aria-label={flowchart ? "Flowchart" : "Sequence diagram"}
        tabIndex={0}
      >
        {description ? <p>{description}</p> : <pre>{chart}</pre>}
        {ready && (
          <Suspense fallback={null}>
            <Chart chart={chart} config={config} />
          </Suspense>
        )}
      </div>
    </figure>
  );
}
