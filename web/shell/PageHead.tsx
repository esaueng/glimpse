// Header controls: refresh with its status, and the OpenZCAD release channel.
import { OPENZCAD_CHANNELS, type OpenZCADChannel } from "../../src/contract";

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
  return (
    <div className="refresh">
      <span className="status" role="status" aria-live="polite">
        {loading
          ? "Loading…"
          : error
            ? "Refresh failed"
            : receivedAt
              ? `Updated ${utcTime(receivedAt).slice(0, 5)} UTC`
              : ""}
      </span>
      <button
        type="button"
        className={loading ? "icon-button is-spinning" : "icon-button"}
        aria-label={receivedAt ? `Refresh, updated ${utcTime(receivedAt)} UTC` : "Refresh"}
        title="Refresh"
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

/** Beta and Stable report separately, so exactly one is always shown. */
export function ChannelToggle({
  channel,
  onChange,
}: {
  channel: OpenZCADChannel;
  onChange: (channel: OpenZCADChannel) => void;
}) {
  return (
    <div className="channel-toggle" role="group" aria-label="OpenZCAD channel">
      <span className="filter-prefix" aria-hidden="true">
        OpenZCAD
      </span>
      {OPENZCAD_CHANNELS.map((site) => (
        <button
          key={site}
          type="button"
          aria-pressed={channel === site}
          onClick={() => onChange(site)}
        >
          {site === "beta" ? "Beta" : "Stable"}
        </button>
      ))}
    </div>
  );
}
