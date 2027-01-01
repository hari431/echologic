import type { ModelEntry } from "../lib/types";
import { SourceBadge } from "./ui";

export function ModelSelect({
  models,
  value,
  onChange,
  id,
  label = "Behavioral model",
}: {
  models: ModelEntry[];
  value: string;
  onChange: (value: string) => void;
  id: string;
  label?: string;
}) {
  const current = models.find((model) => model.id === value);
  return (
    <div className="control-row">
      <label htmlFor={id} className="field">
        {label}
      </label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.name}
          </option>
        ))}
      </select>
      {current !== undefined && <SourceBadge extracted={current.extracted} kind={current.sourceKind} />}
    </div>
  );
}
