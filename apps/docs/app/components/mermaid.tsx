import { useState } from "react";
import { ArrowRightLeft, BookOpenText, Network } from "lucide-react";
import { Button } from "./atoms/button";
import { Tooltip } from "./atoms/tooltip";
import "./mermaid.css";

interface MermaidProps {
  title?: string;
  description?: string;
  source?: string;
  kind: "Flowchart" | "Sequence diagram";
  compact: string;
  wide: string;
}

export function Mermaid({
  title,
  description,
  source,
  kind,
  compact,
  wide,
}: MermaidProps) {
  const flowchart = kind === "Flowchart";
  const Icon = flowchart ? Network : ArrowRightLeft;
  const [textOnly, setTextOnly] = useState(false);
  const action = textOnly ? "Show diagram" : "Read as text";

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
        className="diagram"
        data-flowchart={flowchart || undefined}
        role="region"
        aria-label={kind}
        tabIndex={description && textOnly ? undefined : 0}
      >
        {description ? <p>{description}</p> : <pre>{source}</pre>}
        <div
          className="diagram-compact"
          dangerouslySetInnerHTML={{ __html: compact }}
        />
        <div
          className="diagram-wide"
          dangerouslySetInnerHTML={{ __html: wide }}
        />
      </div>
    </figure>
  );
}
