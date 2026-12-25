import { useState } from "react";
import type { SettingsWriter } from "./types";

export function BudgetForm({ budget, save }: { budget: number | null; save: SettingsWriter }) {
  const [text, setText] = useState(budget === null ? "" : String(budget / 1e6)),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      className="cf-budget"
      onSubmit={async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        setError("");
        try {
          await save({ budget: text === "" ? null : Math.round(Number(text) * 1e6) });
        } catch {
          setError("Could not save the budget. Try again.");
        } finally {
          setSaving(false);
        }
      }}
    >
      <label>
        Account budget for usage, USD per billing period
        <input
          type="number"
          min="0.01"
          max="1000000"
          step="0.01"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="No budget"
        />
      </label>
      <button aria-disabled={saving || undefined}>{saving ? "Saving…" : "Save budget"}</button>
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
      <p className="panel-note">
        Alerts appear at 80% and 100%, when the projection is over the budget, and on days above $5 that cost twice the recent average.
      </p>
    </form>
  );
}
