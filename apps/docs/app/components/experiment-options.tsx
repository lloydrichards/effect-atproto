import { Array as Arr } from "effect";
import { RotateCcw } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Button } from "./atoms/button";
import { Tooltip } from "./atoms/tooltip";

export function ExperimentReset({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <Button variant="ghost" size="icon" aria-label={label} onClick={onClick}>
        <RotateCcw size={18} aria-hidden="true" />
        {children}
      </Button>
    </Tooltip>
  );
}

// Keep the status mounted and announce just the outcome, outside the diagram.
export function ExperimentResult({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("ds-experiment-result", className)}
      role="status"
      aria-atomic="true"
    >
      {children}
    </div>
  );
}

export function ExperimentOptions<T extends string | number>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: ReadonlyArray<T>;
  value: T;
  onSelect: (next: T) => void;
}) {
  const name = useId();

  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="ds-options">
        {Arr.map(options, (option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onSelect(option)}
            />
            {option}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
