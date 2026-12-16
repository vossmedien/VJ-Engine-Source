import { Music, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Messages } from "../i18n";
import type { LibraryTrackChoice } from "../lib/libraryTrackLinkTypes";

const maxTrackLinks = 20;

export function TrackMultiSelect({
  choices,
  disabled = false,
  messages,
  onChange,
  selectedIds,
}: {
  choices: readonly LibraryTrackChoice[];
  disabled?: boolean;
  messages: Messages;
  onChange: (canonicalTrackIds: string[]) => void;
  selectedIds: readonly string[];
}) {
  const [query, setQuery] = useState("");
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const choiceById = useMemo(
    () => new Map(choices.map((choice) => [choice.canonicalTrackId, choice])),
    [choices],
  );
  const current = choices.find((choice) => choice.isCurrent);
  const visible = useMemo(() => {
    const needle = normalizeSearch(query);
    return choices
      .filter(
        (choice) =>
          !needle ||
          normalizeSearch(
            `${choice.artist} ${choice.title} ${choice.label}`,
          ).includes(needle),
      )
      .slice(0, needle ? 50 : 24);
  }, [choices, query]);
  const selectedChoices = selectedIds
    .map((id) => choiceById.get(id))
    .filter((choice): choice is LibraryTrackChoice => Boolean(choice));

  const toggle = (canonicalTrackId: string) => {
    if (disabled) return;
    if (selected.has(canonicalTrackId)) {
      onChange(selectedIds.filter((id) => id !== canonicalTrackId));
      return;
    }
    if (selectedIds.length >= maxTrackLinks) return;
    onChange([...selectedIds, canonicalTrackId]);
  };

  return (
    <div className="track-multi-select">
      <div className="track-multi-select-heading">
        <span>
          <Music size={15} />
          {messages.operations.trackLinkOptional}
        </span>
        <strong>
          {selectedIds.length}/{maxTrackLinks}
        </strong>
      </div>
      <p>{messages.operations.trackLinkHint}</p>
      <div className="track-multi-select-actions">
        <button
          disabled={
            disabled || !current || selected.has(current.canonicalTrackId)
          }
          type="button"
          onClick={() => current && toggle(current.canonicalTrackId)}
        >
          <Music size={14} />
          {messages.operations.useCurrentTrack}
        </button>
        <button
          disabled={disabled || selectedIds.length === 0}
          type="button"
          onClick={() => onChange([])}
        >
          <X size={14} />
          {messages.operations.clearTrackLinks}
        </button>
      </div>
      {selectedChoices.length ? (
        <div
          className="track-selected-chips"
          aria-label={messages.operations.selectedTracks}
        >
          {selectedChoices.map((choice) => (
            <button
              disabled={disabled}
              key={choice.canonicalTrackId}
              title={choice.label}
              type="button"
              onClick={() => toggle(choice.canonicalTrackId)}
            >
              <span>{choice.label}</span>
              <X size={13} />
            </button>
          ))}
        </div>
      ) : (
        <strong className="track-no-assignment">
          {messages.operations.noTrackAssignment}
        </strong>
      )}
      <label className="track-choice-search">
        <Search size={15} />
        <input
          disabled={disabled}
          placeholder={messages.operations.trackSearch}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      <div className="track-choice-list">
        {visible.length ? (
          visible.map((choice) => (
            <label key={choice.canonicalTrackId}>
              <input
                checked={selected.has(choice.canonicalTrackId)}
                disabled={
                  disabled ||
                  (!selected.has(choice.canonicalTrackId) &&
                    selectedIds.length >= maxTrackLinks)
                }
                type="checkbox"
                onChange={() => toggle(choice.canonicalTrackId)}
              />
              <span className="track-choice-copy">
                <strong>{choice.title}</strong>
                <small className="track-choice-artist">
                  {choice.artist || choice.origins.join(" · ")}
                </small>
              </span>
              {choice.isCurrent ? <em>{messages.queue.nowPlaying}</em> : null}
            </label>
          ))
        ) : (
          <p>{messages.operations.noTracksFound}</p>
        )}
      </div>
      <small className="track-link-limit">
        {messages.operations.trackLinkLimit}
      </small>
    </div>
  );
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .trim();
}
