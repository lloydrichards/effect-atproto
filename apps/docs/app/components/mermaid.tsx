import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowRightLeft, BookOpenText, Network } from "lucide-react";
import type { MermaidProps } from "mdx-mermaid/lib/Mermaid";
import { Button } from "./atoms/button";
import { Tooltip } from "./atoms/tooltip";
import "./mermaid.css";

const loadMermaid = () => import("mdx-mermaid/lib/Mermaid");
const fontFamily = "Inter Variable, Inter Fallback, sans-serif";

const Chart = lazy(() =>
  loadMermaid().then((module) => ({
    default: module.Mermaid,
  })),
);

// The static description stays in the figure if the optional SVG fails.
class ChartBoundary extends Component<{
  children: ReactNode;
  onError: () => void;
}> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.onError();
  }

  override render() {
    if (this.state.failed) return null;

    return <Suspense fallback={null}>{this.props.children}</Suspense>;
  }
}

const config = {
  // The SVG inherits the page palette, so switching themes keeps the scroll position.
  mermaid: {
    theme: "base",
    securityLevel: "strict",
    suppressErrorRendering: true,
    fontFamily,
    htmlLabels: false,
    look: "classic",
    flowchart: {
      minNodeWidth: 0,
      padding: 8,
      nodeSpacing: 36,
      rankSpacing: 44,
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
      actorFontFamily: fontFamily,
      actorFontWeight: 700,
      messageFontFamily: fontFamily,
      messageFontWeight: 550,
      noteFontFamily: fontFamily,
      noteFontWeight: 700,
      diagramMarginX: 8,
      width: 92,
      height: 44,
      actorMargin: 22,
      wrapPadding: 6,
      mirrorActors: false,
    },
  },
} satisfies NonNullable<MermaidProps["config"]>;

const wideConfig = {
  mermaid: {
    ...config.mermaid,
    sequence: {
      ...config.mermaid.sequence,
      width: 128,
      actorMargin: 68,
      wrapPadding: 10,
    },
    flowchart: {
      ...config.mermaid.flowchart,
      nodeSpacing: 70,
      wrappingWidth: 220,
      padding: 12,
    },
  },
};

export function Mermaid({ chart }: MermaidProps) {
  const flowchart = /^\s*flowchart\b/u.test(chart);
  const title = /^\s*accTitle:[ \t]*(.+)$/mu.exec(chart)?.[1];
  const description = /^\s*accDescr:[ \t]*(.+)$/mu.exec(chart)?.[1];
  const Icon = flowchart ? Network : ArrowRightLeft;
  const region = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [wide, setWide] = useState(false);
  const [textOnly, setTextOnly] = useState(false);
  const action = textOnly ? "Show diagram" : "Read as text";

  useEffect(() => {
    const target = region.current;
    const Resize = target?.ownerDocument.defaultView?.ResizeObserver;

    if (!target || !Resize) return undefined;

    // Increase lane spacing on wide diagrams without scaling up their text.
    const observer = new Resize(([entry]) => {
      if (entry) setWide(entry.contentRect.width >= 480);
    });

    observer.observe(target);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = region.current;
    const Observer = target?.ownerDocument.defaultView?.IntersectionObserver;

    if (!target || !Observer) {
      setReady(true);

      return undefined;
    }

    const observer = new Observer(
      (entries) => {
        // A fast scroll can arrive in the same batch as the initial offscreen entry.
        if (!entries.at(-1)?.isIntersecting) return;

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
    <figure className="diagram-figure" data-text={textOnly || undefined}>
      {title && (
        <figcaption className="diagram-caption">
          <Icon aria-hidden="true" size={18} />
          <span>{title}</span>
          {description && (
            <Tooltip label={action}>
              <Button
                variant="ghost"
                aria-label={action}
                onClick={() => setTextOnly(!textOnly)}
              >
                {textOnly ? <Icon size={18} /> : <BookOpenText size={18} />}
                <span>{textOnly ? "Diagram" : "Text"}</span>
              </Button>
            </Tooltip>
          )}
        </figcaption>
      )}
      <div
        ref={region}
        className="diagram"
        data-flowchart={flowchart || undefined}
        role="region"
        aria-label={flowchart ? "Flowchart" : "Sequence diagram"}
        tabIndex={description && (!ready || textOnly) ? undefined : 0}
      >
        {description ? <p>{description}</p> : <pre>{chart}</pre>}
        {ready && (
          <ChartBoundary key={chart} onError={() => setTextOnly(true)}>
            <Chart chart={chart} config={wide ? wideConfig : config} />
          </ChartBoundary>
        )}
      </div>
    </figure>
  );
}
