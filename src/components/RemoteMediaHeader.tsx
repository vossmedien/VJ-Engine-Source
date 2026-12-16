import { RefreshCw, Search, X } from "lucide-react";
import type { Messages } from "../i18n";
import type { MediaClip, PlayerState } from "../lib/player";
import { mediaModeDetail } from "./remoteQueueModel";
import {
  remoteLibraryFilters,
  type RemoteLibraryFilter,
  type RemoteQueueMode,
} from "./remoteQueuePreferences";

export function RemoteMediaModeHeader({
  filterId,
  libraryCount,
  messages,
  mode,
  nextClip,
  playlistCount,
  searchQuery,
}: {
  filterId: RemoteLibraryFilter;
  libraryCount: number;
  messages: Messages;
  mode: RemoteQueueMode;
  nextClip: MediaClip | null;
  playlistCount: number;
  searchQuery: string;
}) {
  const detail = mediaModeDetail({
    filterId,
    libraryCount,
    messages,
    mode,
    nextClip,
    playlistCount,
    searchQuery,
  });

  return (
    <section className="remote-media-mode-header">
      <span>{messages.remote.mediaModes[mode]}</span>
      <strong>{detail}</strong>
    </section>
  );
}

export function RemoteQueueModeSwitch({
  messages,
  mode,
  onChange,
}: {
  messages: Messages;
  mode: RemoteQueueMode;
  onChange: (mode: RemoteQueueMode) => void;
}) {
  return (
    <div className="remote-queue-mode" role="group">
      <button
        aria-pressed={mode === "playlist"}
        className={mode === "playlist" ? "active" : ""}
        type="button"
        onClick={() => onChange("playlist")}
      >
        {messages.remote.mediaModes.playlist}
      </button>
      <button
        aria-pressed={mode === "library"}
        className={mode === "library" ? "active" : ""}
        type="button"
        onClick={() => onChange("library")}
      >
        {messages.remote.mediaModes.library}
      </button>
    </div>
  );
}

export function RemoteSearchField({
  clearLabel,
  label,
  onChange,
  searchQuery,
}: {
  clearLabel: string;
  label: string;
  onChange: (query: string) => void;
  searchQuery: string;
}) {
  return (
    <label className="remote-library-search">
      <Search size={16} />
      <input
        aria-label={label}
        placeholder={label}
        type="search"
        value={searchQuery}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {searchQuery ? (
        <button
          aria-label={clearLabel}
          className="remote-library-clear-search"
          title={clearLabel}
          type="button"
          onClick={() => onChange("")}
        >
          <X size={15} />
        </button>
      ) : null}
    </label>
  );
}

export function RemoteLibraryFilterChips({
  activeFilter,
  messages,
  onChange,
}: {
  activeFilter: RemoteLibraryFilter;
  messages: Messages;
  onChange: (filter: RemoteLibraryFilter) => void;
}) {
  return (
    <div
      aria-label={messages.library.allFolders}
      className="remote-library-filters"
    >
      {remoteLibraryFilters.map((id) => (
        <button
          aria-pressed={activeFilter === id}
          className={activeFilter === id ? "active" : ""}
          key={id}
          type="button"
          onClick={() => onChange(id)}
        >
          {messages.library.folders[id]}
        </button>
      ))}
    </div>
  );
}

export function RemoteMediaStatusBar({
  activeSource,
  discoveryStatus,
  isCommandPending,
  libraryClipCount,
  messages,
  onRefreshLibrary,
  playlistClipCount,
}: {
  activeSource: PlayerState["controls"]["libraryStatus"]["activeSource"];
  discoveryStatus: PlayerState["controls"]["libraryStatus"]["discoveryStatus"];
  isCommandPending: (command: Record<string, unknown>) => boolean;
  libraryClipCount: number;
  messages: Messages;
  onRefreshLibrary: () => void | Promise<unknown>;
  playlistClipCount: number;
}) {
  return (
    <footer
      aria-label={messages.remote.mediaStatus}
      className="remote-media-status-bar"
    >
      <div className="remote-media-status-metrics">
        <RemoteMediaMetric
          label={messages.queue.sourceLabel}
          value={messages.queue.source[activeSource]}
        />
        <RemoteMediaMetric
          label={messages.queue.title}
          value={String(playlistClipCount)}
        />
        <RemoteMediaMetric
          label={messages.library.title}
          value={String(libraryClipCount)}
        />
        <RemoteMediaMetric
          label={messages.remote.discovery}
          value={messages.remote.discoveryStates[discoveryStatus]}
        />
      </div>
      <button
        aria-label={messages.remote.actions.refreshLibrary}
        className="remote-media-refresh-button"
        disabled={isCommandPending({ command: "refresh-library" })}
        title={messages.remote.actions.refreshLibrary}
        type="button"
        onClick={() => void onRefreshLibrary()}
      >
        <RefreshCw size={18} />
        <span className="remote-visually-hidden">
          {messages.remote.actions.refreshLibrary}
        </span>
      </button>
    </footer>
  );
}

export function RemoteMediaMetric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="remote-media-metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
