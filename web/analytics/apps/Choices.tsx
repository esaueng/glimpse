// Radio groups: a row of short choices, and cards with a line of explanation.
import { useId, type ReactNode } from "react";

export interface Choice<T extends string> {
  id: T;
  name: string;
  text?: string;
}

/** One question with its choices side by side. `text` explains it and is read out with it. */
export function ChoiceRow<T extends string>({
  label,
  text,
  hideLabel = false,
  choices,
  value,
  onChange,
}: {
  label: string;
  text?: ReactNode;
  hideLabel?: boolean;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <fieldset className="choice-row" aria-describedby={text ? `${id}-text` : undefined}>
      <legend className={hideLabel ? "sr-only" : undefined}>{label}</legend>
      {text && (
        <p id={`${id}-text`} className="muted small">
          {text}
        </p>
      )}
      <span className="choice-set">
        {choices.map((choice) => (
          <label key={choice.id} data-choice={choice.id}>
            <input type="radio" name={id} value={choice.id} checked={value === choice.id} onChange={() => onChange(choice.id)} />
            <span>{choice.name}</span>
          </label>
        ))}
      </span>
    </fieldset>
  );
}

/** Choices that need a sentence each. `value` null: none of them fits what is set. */
export function ChoiceCards<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <fieldset className="choice-cards">
      <legend>{label}</legend>
      {choices.map((choice) => (
        <label key={choice.id}>
          <input
            type="radio"
            name={id}
            value={choice.id}
            checked={value === choice.id}
            aria-describedby={`${id}-${choice.id}`}
            onChange={() => onChange(choice.id)}
          />
          <strong>{choice.name}</strong>
          <span id={`${id}-${choice.id}`} className="muted small">
            {choice.text}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
