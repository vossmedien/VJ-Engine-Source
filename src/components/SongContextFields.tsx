import type { Messages } from "../i18n";
import type { AiSongContext } from "../lib/aiSongContext";

type SongContextFieldsProps = {
  context: AiSongContext;
  messages: Messages;
  variant: "desktop" | "remote";
  onChange: (context: AiSongContext) => void;
};

export function SongContextFields({
  context,
  messages,
  onChange,
  variant,
}: SongContextFieldsProps) {
  const remote = variant === "remote";
  const toggleClass = remote
    ? "remote-toggle song-context-toggle"
    : "operations-context-toggle song-context-toggle";
  const fieldClass = remote
    ? "remote-field-stack song-context-field"
    : "operations-field operations-field-wide song-context-field";
  const noteClass = remote
    ? "remote-ai-note song-context-note"
    : "operation-note song-context-note";
  const source = context.source ?? "summary";

  return (
    <div className="song-context-fields">
      <label className={toggleClass}>
        <input
          checked={context.enabled}
          type="checkbox"
          onChange={(event) =>
            onChange({ ...context, enabled: event.currentTarget.checked })
          }
        />
        <span>{messages.operations.aiUseSongContext}</span>
      </label>
      {context.enabled ? (
        <>
          <label className={fieldClass}>
            <span>{messages.operations.aiSongContextSource}</span>
            <select
              value={source}
              onChange={(event) =>
                onChange({
                  ...context,
                  source: event.currentTarget.value as AiSongContext["source"],
                })
              }
            >
              <option value="summary">
                {messages.operations.aiSongContextSourceSummary}
              </option>
              <option value="lyrics">
                {messages.operations.aiSongContextSourceLyrics}
              </option>
              <option value="web">
                {messages.operations.aiSongContextSourceWeb}
              </option>
              <option value="track">
                {messages.operations.aiSongContextSourceTrack}
              </option>
              <option value="live">
                {messages.operations.aiSongContextSourceLive}
              </option>
            </select>
          </label>
          {source === "track" ? (
            <div className="song-context-track-grid">
              <label className={fieldClass}>
                <span>{messages.operations.aiSongContextTrackTitle}</span>
                <input
                  maxLength={120}
                  value={context.title ?? ""}
                  onChange={(event) =>
                    onChange({ ...context, title: event.currentTarget.value })
                  }
                />
              </label>
              <label className={fieldClass}>
                <span>{messages.operations.aiSongContextArtist}</span>
                <input
                  maxLength={120}
                  value={context.artist ?? ""}
                  onChange={(event) =>
                    onChange({ ...context, artist: event.currentTarget.value })
                  }
                />
              </label>
              <label className={fieldClass}>
                <span>{messages.operations.aiSongContextGenre}</span>
                <input
                  maxLength={120}
                  value={context.genre ?? ""}
                  onChange={(event) =>
                    onChange({ ...context, genre: event.currentTarget.value })
                  }
                />
              </label>
            </div>
          ) : null}
          <label className={fieldClass}>
            <span>{messages.operations.aiSongContextSummary}</span>
            <textarea
              maxLength={520}
              placeholder={messages.operations.aiSongContextPlaceholder}
              value={context.summary}
              onChange={(event) =>
                onChange({ ...context, summary: event.currentTarget.value })
              }
            />
          </label>
          <p className={noteClass}>
            {source === "track"
              ? messages.operations.aiSongContextTrackHint
              : source === "live"
                ? messages.operations.aiSongContextLiveHint
                : source === "web"
                  ? messages.operations.aiSongContextWebHint
                  : source === "lyrics"
                    ? messages.operations.aiSongContextLyricsHint
                    : messages.operations.aiSongContextHint}
          </p>
        </>
      ) : null}
    </div>
  );
}
