import { Array as Arr } from "effect";
import { useId } from "react";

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
