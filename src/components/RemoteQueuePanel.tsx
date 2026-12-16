import { Check, SkipBack, SkipForward, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { formatMessage, type Messages } from "../i18n";
import { clipMatchesSearch } from "../lib/clipSearch";
import type { MediaClip, PlayerState } from "../lib/player";
import {
  readRemoteQueuePreferences,
  writeRemoteQueuePreferences,
  type RemoteQueuePreferences,
} from "./remoteQueuePreferences";
import { nextQueueClip } from "./remoteQueueLogic";
import { RemoteLibraryRow } from "./RemoteLibraryRow";
import {
  buildRemoteLibrary,
  downBeforeClipId,
  libraryFilterSummaryLabel,
  upBeforeClipId,
} from "./remoteQueueModel";
import {
  RemoteLibraryFilterChips,
  RemoteMediaModeHeader,
  RemoteMediaStatusBar,
  RemoteQueueModeSwitch,
  RemoteSearchField,
} from "./RemoteMediaHeader";
import {
  RemotePendingAiRow,
  RemoteQueueFocus,
  RemoteQueueRow,
} from "./RemoteQueueRows";
import { useRemoteTrackLinkEditor } from "./useTrackLinkEditor";
import { VirtualizedList } from "./VirtualizedList";
type RemoteQueuePanelProps = {
  activeClip: MediaClip | null;
  activeClipId: string | null;
  clips: MediaClip[];
  freshClipIds?: Set<string>;
  libraryClips: MediaClip[];
  messages: Messages;
  playerState: PlayerState;
  isCommandPending: (command: Record<string, unknown>) => boolean;
  onNext: () => void | Promise<unknown>;
  onPrevious: () => void | Promise<unknown>;
  pendingAiJobs?: AiVideoJobStatus[];
  onMoveClip: (
    clipId: string,
    beforeClipId: string | null,
  ) => void | Promise<unknown>;
  onPlayClip: (clipId: string) => void | Promise<unknown>;
  onQueueNext: (clipId: string) => void | Promise<unknown>;
  onRefreshLibrary: () => void | Promise<unknown>;
  onAcceptReview?: (clip: MediaClip) => void | Promise<unknown>;
  onRemoveClip: (clip: MediaClip, source: RemoteClipDeleteSource) => void;
  onRemoveClips?: (clipIds: string[]) => void | Promise<unknown>;
  token?: string;
};

export type RemoteClipDeleteSource = "library" | "playlist";

export function RemoteQueuePanel({
  activeClip,
  activeClipId,
  clips,
  freshClipIds = new Set(),
  libraryClips: remoteLibraryClips,
  isCommandPending,
  messages,
  onNext,
  onMoveClip,
  pendingAiJobs = [],
  onPlayClip,
  onPrevious,
  onQueueNext,
  onRefreshLibrary,
  onAcceptReview,
  onRemoveClip,
  onRemoveClips = () => undefined,
  playerState,
  token = "",
}: RemoteQueuePanelProps) {
  const [preferences, setPreferences] = useState(readRemoteQueuePreferences);
  const [selectedPlaylistClipIds, setSelectedPlaylistClipIds] = useState<
    Set<string>
  >(() => new Set());
  const trackEditor = useRemoteTrackLinkEditor(
    messages,
    token,
    onRefreshLibrary,
  );
  const { filterId, librarySearchQuery, mode, playlistSearchQuery } =
    preferences;
  const libraryViewIsFiltered =
    filterId !== "ready" || librarySearchQuery.trim().length > 0;
  const playlistViewIsFiltered = playlistSearchQuery.trim().length > 0;
  const nextClip = nextQueueClip(clips, activeClipId);
  const playlistRows = useMemo(
    () =>
      clips
        .map((clip, index) => ({ clip, index }))
        .filter(({ clip }) => clip.id !== activeClipId)
        .filter(({ clip }) => clipMatchesSearch(clip, playlistSearchQuery)),
    [activeClipId, clips, playlistSearchQuery],
  );
  const playlistItems = useMemo<
    Array<
      | { kind: "pending"; job: AiVideoJobStatus }
      | { kind: "clip"; clip: MediaClip; index: number }
    >
  >(
    () => [
      ...pendingAiJobs.map((job) => ({ kind: "pending" as const, job })),
      ...playlistRows.map(({ clip, index }) => ({
        kind: "clip" as const,
        clip,
        index,
      })),
    ],
    [pendingAiJobs, playlistRows],
  );
  const activeSelectedPlaylistClipIds = useMemo(() => {
    const visibleIds = new Set(playlistRows.map(({ clip }) => clip.id));

    return new Set(
      [...selectedPlaylistClipIds].filter((clipId) => visibleIds.has(clipId)),
    );
  }, [playlistRows, selectedPlaylistClipIds]);
  const allPlaylistRowsSelected =
    playlistRows.length > 0 &&
    playlistRows.every(({ clip }) =>
      activeSelectedPlaylistClipIds.has(clip.id),
    );
  const selectedPlaylistClipCount = activeSelectedPlaylistClipIds.size;
  const libraryClipCount = remoteLibraryClips.length;
  const librarySource =
    libraryClipCount > 0 ? remoteLibraryClips : playerState.playlist;
  const libraryClips = useMemo(
    () => buildRemoteLibrary(librarySource, filterId, librarySearchQuery),
    [filterId, librarySource, librarySearchQuery],
  );
  const libraryFilterSummary = libraryFilterSummaryLabel(
    libraryClips.length,
    filterId,
    messages,
  );
  const discoveryStatus = playerState.controls.libraryStatus.discoveryStatus;
  const updatePreferences = useCallback(
    (partial: Partial<RemoteQueuePreferences>) => {
      setPreferences((current) => {
        const next = { ...current, ...partial };
        writeRemoteQueuePreferences(next);
        return next;
      });
    },
    [],
  );
  const queueNextAndShowPlaylist = useCallback(
    async (clipId: string) => {
      const queued = await onQueueNext(clipId);

      if (queued !== false) {
        updatePreferences({ mode: "playlist" });
      }
    },
    [onQueueNext, updatePreferences],
  );
  const togglePlaylistSelection = useCallback((clipId: string) => {
    setSelectedPlaylistClipIds((current) => {
      const next = new Set(current);

      if (next.has(clipId)) {
        next.delete(clipId);
      } else {
        next.add(clipId);
      }

      return next;
    });
  }, []);
  const toggleVisiblePlaylistSelection = useCallback(() => {
    setSelectedPlaylistClipIds((current) => {
      if (allPlaylistRowsSelected) {
        return new Set();
      }

      const next = new Set(current);

      for (const { clip } of playlistRows) {
        next.add(clip.id);
      }

      return next;
    });
  }, [allPlaylistRowsSelected, playlistRows]);
  const removeSelectedPlaylistClips = useCallback(() => {
    const clipIds = [...activeSelectedPlaylistClipIds];

    if (!clipIds.length) {
      return;
    }

    if (!window.confirm(messages.queue.removeSelectedConfirm)) {
      return;
    }

    void onRemoveClips(clipIds);
    setSelectedPlaylistClipIds(new Set());
  }, [
    activeSelectedPlaylistClipIds,
    messages.queue.removeSelectedConfirm,
    onRemoveClips,
  ]);

  return (
    <section className="remote-card">
      <div className="remote-card-heading">
        <h2>
          {mode === "playlist" ? messages.queue.title : messages.library.title}
        </h2>
        <RemoteQueueModeSwitch
          messages={messages}
          mode={mode}
          onChange={(nextMode) => updatePreferences({ mode: nextMode })}
        />
      </div>

      <RemoteMediaModeHeader
        filterId={filterId}
        libraryCount={libraryClips.length}
        messages={messages}
        mode={mode}
        nextClip={nextClip}
        playlistCount={clips.length}
        searchQuery={
          mode === "playlist" ? playlistSearchQuery : librarySearchQuery
        }
      />

      {mode === "playlist" ? (
        <>
          <div className="remote-queue-spotlight">
            <RemoteQueueFocus
              clip={activeClip}
              fallback={messages.queue.empty}
              label={messages.queue.nowPlaying}
              messages={messages}
            />
            <RemoteQueueFocus
              clip={nextClip}
              fallback={messages.queue.empty}
              label={messages.queue.upNext}
              messages={messages}
            />
          </div>
          <div className="remote-action-grid remote-queue-shortcuts">
            <button
              disabled={
                !clips.length || isCommandPending({ command: "previous" })
              }
              type="button"
              onClick={() => void onPrevious()}
            >
              <SkipBack size={18} />
              <span>{messages.remote.actions.previous}</span>
            </button>
            <button
              className="primary"
              disabled={!nextClip || isCommandPending({ command: "next" })}
              type="button"
              onClick={() => void onNext()}
            >
              <SkipForward size={18} />
              <span>{messages.remote.actions.next}</span>
            </button>
          </div>
          <RemoteSearchField
            clearLabel={messages.queue.clearSearch}
            label={messages.queue.search}
            searchQuery={playlistSearchQuery}
            onChange={(nextSearchQuery) =>
              updatePreferences({ playlistSearchQuery: nextSearchQuery })
            }
          />
          {playlistViewIsFiltered ? (
            <p className="remote-library-filter-summary">
              {formatMessage(messages.remote.mediaModeSearchSuffix, {
                query: playlistSearchQuery.trim(),
              })}
            </p>
          ) : null}
          {playlistRows.length ? (
            <div className="remote-queue-batch-actions">
              <button type="button" onClick={toggleVisiblePlaylistSelection}>
                <Check size={15} />
                <span>
                  {allPlaylistRowsSelected
                    ? messages.queue.clearSelection
                    : messages.queue.selectAll}
                </span>
              </button>
              <button
                className="danger"
                disabled={!selectedPlaylistClipCount}
                type="button"
                onClick={removeSelectedPlaylistClips}
              >
                <Trash2 size={15} />
                <span>{messages.queue.removeSelected}</span>
                {selectedPlaylistClipCount ? (
                  <strong>{selectedPlaylistClipCount}</strong>
                ) : null}
              </button>
            </div>
          ) : null}
          <VirtualizedList
            className="remote-queue-list"
            estimateSize={84}
            getItemKey={(item) =>
              item.kind === "pending"
                ? `pending-${item.job.id}`
                : `clip-${item.clip.id}`
            }
            items={playlistItems}
            maxHeight="min(62vh, 640px)"
            renderItem={(item) => {
              if (item.kind === "pending") {
                return (
                  <RemotePendingAiRow job={item.job} messages={messages} />
                );
              }
              const { clip, index } = item;
              return (
                <RemoteQueueRow
                  active={clip.id === activeClipId}
                  clip={clip}
                  downBeforeClipId={downBeforeClipId(clips, index)}
                  fresh={freshClipIds.has(clip.id)}
                  isFirst={index === 0}
                  isLast={index === clips.length - 1}
                  isCommandPending={isCommandPending}
                  messages={messages}
                  selectedForBatch={activeSelectedPlaylistClipIds.has(clip.id)}
                  upBeforeClipId={upBeforeClipId(clips, index)}
                  onMoveClip={onMoveClip}
                  onPlayClip={onPlayClip}
                  onRemoveClip={(clip) => onRemoveClip(clip, "playlist")}
                  onToggleSelected={() => togglePlaylistSelection(clip.id)}
                />
              );
            }}
          />
        </>
      ) : (
        <>
          <div className="remote-library-tools">
            <RemoteSearchField
              clearLabel={messages.library.clearSearch}
              label={messages.library.search}
              searchQuery={librarySearchQuery}
              onChange={(nextSearchQuery) =>
                updatePreferences({ librarySearchQuery: nextSearchQuery })
              }
            />
            <RemoteLibraryFilterChips
              activeFilter={filterId}
              messages={messages}
              onChange={(nextFilter) =>
                updatePreferences({ filterId: nextFilter })
              }
            />
            <p className="remote-library-filter-summary">
              {libraryFilterSummary}
            </p>
            {libraryViewIsFiltered ? (
              <button
                className="remote-library-reset-filters"
                type="button"
                onClick={() =>
                  updatePreferences({
                    filterId: "ready",
                    librarySearchQuery: "",
                  })
                }
              >
                <X size={15} />
                <span>{messages.library.resetFilters}</span>
              </button>
            ) : null}
          </div>
          {libraryClips.length ? (
            <VirtualizedList
              className="remote-library-list"
              estimateSize={132}
              getItemKey={(clip) => clip.id}
              items={libraryClips}
              maxHeight="min(62vh, 640px)"
              renderItem={(clip) => (
                <RemoteLibraryRow
                  active={clip.id === activeClipId}
                  clip={clip}
                  isCommandPending={isCommandPending}
                  messages={messages}
                  trackContext={playerState.controls.trackContext}
                  onAcceptReview={() => void onAcceptReview?.(clip)}
                  onDelete={() => onRemoveClip(clip, "library")}
                  onEditTrackLinks={
                    token && clip.assetId
                      ? () => trackEditor.open(clip)
                      : undefined
                  }
                  onPlay={() => void onPlayClip(clip.id)}
                  onQueueNext={() => void queueNextAndShowPlaylist(clip.id)}
                />
              )}
            />
          ) : (
            <div className="remote-library-list">
              <p className="remote-queue-empty">{messages.library.noClips}</p>
            </div>
          )}
        </>
      )}

      <RemoteMediaStatusBar
        activeSource={playerState.controls.libraryStatus.activeSource}
        discoveryStatus={discoveryStatus}
        isCommandPending={isCommandPending}
        libraryClipCount={libraryClipCount}
        messages={messages}
        playlistClipCount={clips.length}
        onRefreshLibrary={onRefreshLibrary}
      />
      {trackEditor.editor}
    </section>
  );
}
