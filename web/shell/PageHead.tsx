// Refresh, with its status for whoever asks: the button's name and tooltip carry the time.
const utcTime = (iso: string) => new Date(iso).toISOString().slice(11, 19);

export function Refresh({
  loading,
  error,
  receivedAt,
  onRefresh,
}: {
  loading: boolean;
  error?: string;
  receivedAt?: string | null;
  onRefresh: () => void;
}) {
  const updated = receivedAt ? `updated ${utcTime(receivedAt)} UTC` : "";
  return (
    <div className="refresh">
      <span className={error && !loading ? "status" : "status sr-only"} role="status" aria-live="polite">
        {loading ? "Loading…" : error ? "Refresh failed" : updated && `U${updated.slice(1)}`}
      </span>
      <button
        type="button"
        className={loading ? "icon-button is-spinning" : "icon-button"}
        aria-label={["Refresh", updated].filter(Boolean).join(", ")}
        title={updated ? `Refresh · ${updated}` : "Refresh"}
        // aria-disabled keeps focus on the button while loading.
        aria-disabled={loading}
        onClick={() => {
          if (!loading) onRefresh();
        }}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
          <path d="M21 3v5h-5" />
        </svg>
      </button>
    </div>
  );
}
