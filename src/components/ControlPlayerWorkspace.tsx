import {
  useCallback,
  useMemo,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import type { Messages } from "../i18n";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { useLiveQueueHeight } from "../hooks/useLiveQueueHeight";
import { useReactCommitProbe } from "../hooks/useReactCommitProbe";
import type { MediaClip, PlayerCommand, PlayerState } from "../lib/player";
import {
  type PlayerRealtimeStore,
  usePlayerRealtimeStore,
} from "../lib/playerRealtimeStore";
import type { DisplayInfo } from "./ControlApp";
import { ControlCommandRail } from "./ControlCommandRail";
import { LiveCountdown } from "./LiveCountdown";
import { LiveCockpitOverview } from "./LiveCockpitOverview";
import { LivePreviewVideoStage } from "./LivePreviewVideoStage";
import { LiveOutputControls } from "./LiveOutputControls";
import { LiveVisualOffsetControl } from "./LiveVisualOffsetControl";
import { MetricValue } from "./MetricValue";
import {
  PendingAiClipRow,
  PlaylistClipRow,
  type PlaylistDropTarget,
} from "./PlaylistClipRow";
import { QueueSearchField } from "./QueueSearchField";
import { VirtualizedList } from "./VirtualizedList";

type Props = {
  playerState: PlayerState;
  realtimeStore: PlayerRealtimeStore;
  active: boolean;
  messages: Messages;
  remoteStatus: RemoteStatus | null;
  beatClock: UseBeatClockResult;
  displays: DisplayInfo[];
  selectedDisplayId: number;
  selectedClip: MediaClip | undefined;
  visibleQueueClips: MediaClip[];
  pendingAiJobs: AiVideoJobStatus[];
  selectedQueueClipIds: Set<string>;
  selectedQueueClipCount: number;
  allQueueClipsSelected: boolean;
  freshPlaylistClipIds: Set<string>;
  draggedClipId: string | null;
  dropTarget: PlaylistDropTarget | null;
  queueSearchQuery: string;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  onSelectedDisplayChange: (displayId: number) => void;
  refreshLibrary: () => void;
  setQueueSearchQuery: (value: string) => void;
  toggleAllQueueClips: () => void;
  removeSelectedFromPlaylist: () => void;
  reorderPlaylistClip: (clipId: string, beforeClipId: string | null) => void;
  toggleQueueClipSelection: (clipId: string) => void;
  setQueueDeleteClip: (clip: MediaClip) => void;
  setDraggedClipId: Dispatch<SetStateAction<string | null>>;
  setDropTarget: Dispatch<SetStateAction<PlaylistDropTarget | null>>;
};

export function ControlPlayerWorkspace(props: Props) {
  const {
    dispatchPlayerCommand,
    draggedClipId,
    dropTarget,
    freshPlaylistClipIds,
    messages,
    playerState,
    reorderPlaylistClip,
    selectedQueueClipIds,
    setDraggedClipId,
    setDropTarget,
    setQueueDeleteClip,
    toggleQueueClipSelection,
  } = props;
  useReactCommitProbe("control-live-workspace");
  const previewRef = useRef<HTMLElement | null>(null);
  const queueRef = useRef<HTMLElement | null>(null);
  const queueHeightStyle = useLiveQueueHeight(
    props.active,
    previewRef,
    queueRef,
  );
  const playlistIndexByClipId = useMemo(
    () => new Map(playerState.playlist.map((clip, index) => [clip.id, index])),
    [playerState.playlist],
  );
  const queueItems = useMemo(() => {
    const items: Array<
      | { kind: "pending"; job: AiVideoJobStatus }
      | { kind: "clip"; clip: MediaClip }
      | { kind: "empty" }
    > = [
      ...props.pendingAiJobs.map((job) => ({ kind: "pending" as const, job })),
      ...props.visibleQueueClips.map((clip) => ({
        kind: "clip" as const,
        clip,
      })),
    ];
    return items.length ? items : [{ kind: "empty" as const }];
  }, [props.pendingAiJobs, props.visibleQueueClips]);
  const getQueueItemKey = useCallback(
    (item: (typeof queueItems)[number]) =>
      item.kind === "pending"
        ? `pending-${item.job.id}`
        : item.kind === "clip"
          ? `clip-${item.clip.id}`
          : "empty",
    [],
  );
  const renderQueueItem = useCallback(
    (item: (typeof queueItems)[number]) => {
      if (item.kind === "pending") {
        return <PendingAiClipRow job={item.job} messages={messages} />;
      }
      if (item.kind === "empty") {
        return <p className="queue-empty">{messages.queue.empty}</p>;
      }

      const clip = item.clip;
      const index = playlistIndexByClipId.get(clip.id) ?? -1;
      return (
        <PlaylistClipRow
          clip={clip}
          draggedClipId={draggedClipId}
          dropTarget={dropTarget}
          fresh={freshPlaylistClipIds.has(clip.id)}
          messages={messages}
          nextClipId={
            index >= 0 ? (playerState.playlist[index + 1]?.id ?? null) : null
          }
          previewPlacement={index < 4 ? "below" : "above"}
          selected={clip.id === playerState.selectedClipId}
          selectedForBatch={selectedQueueClipIds.has(clip.id)}
          trackContext={playerState.controls.trackContext}
          deckLabels={{
            A: messages.layers.deckA,
            B: messages.layers.deckB,
          }}
          onSelect={() =>
            dispatchPlayerCommand({
              type: "select-clip",
              clipId: clip.id,
            })
          }
          onAssign={(layer) =>
            dispatchPlayerCommand({
              type: "assign-layer",
              layer,
              clipId: clip.id,
            })
          }
          onDragEnd={() => {
            setDraggedClipId(null);
            setDropTarget(null);
          }}
          onDragStart={(clipId) => {
            setDraggedClipId(clipId);
            setDropTarget(null);
          }}
          onDropTarget={setDropTarget}
          onRemove={() => setQueueDeleteClip(clip)}
          onReorder={reorderPlaylistClip}
          onToggleSelected={() => toggleQueueClipSelection(clip.id)}
        />
      );
    },
    [
      messages,
      playerState.controls.trackContext,
      playerState.playlist,
      playerState.selectedClipId,
      playlistIndexByClipId,
      dispatchPlayerCommand,
      draggedClipId,
      dropTarget,
      freshPlaylistClipIds,
      reorderPlaylistClip,
      selectedQueueClipIds,
      setDraggedClipId,
      setDropTarget,
      setQueueDeleteClip,
      toggleQueueClipSelection,
    ],
  );
  return (
    <>
      <ControlCommandRail
        dispatchPlayerCommand={props.dispatchPlayerCommand}
        messages={messages}
        playerState={playerState}
      />
      <section
        className="preview-panel"
        aria-labelledby="preview-heading"
        ref={previewRef}
      >
        <div className="panel-heading">
          <div>
            <h2 id="preview-heading">{messages.preview.title}</h2>
            <p>
              {playerState.outputOpen
                ? messages.preview.outputOpen
                : messages.preview.outputClosed}
            </p>
          </div>
          <span className="active-layer">
            {playerState.activeLayer === "A"
              ? messages.layers.deckA
              : messages.layers.deckB}
          </span>
        </div>
        <ControlLiveRuntime
          active={props.active}
          beatClock={props.beatClock}
          dispatchPlayerCommand={props.dispatchPlayerCommand}
          displays={props.displays}
          messages={messages}
          onSelectedDisplayChange={props.onSelectedDisplayChange}
          remoteStatus={props.remoteStatus}
          selectedDisplayId={props.selectedDisplayId}
          realtimeStore={props.realtimeStore}
        />
        <LiveVisualOffsetControl
          messages={messages}
          offsetMs={props.beatClock.state.visualOffsetMs}
          onChange={props.beatClock.setOffset}
        />
        <label className="range-control">
          <span>{messages.preview.crossfade}</span>
          <input
            id="crossfade"
            name="crossfade"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={playerState.crossfade}
            onChange={(event) =>
              props.dispatchPlayerCommand({
                type: "set-crossfade",
                value: Number(event.currentTarget.value),
              })
            }
          />
          <strong>{Math.round(playerState.crossfade * 100)}%</strong>
        </label>
      </section>
      <section
        className="queue-panel"
        aria-labelledby="queue-heading"
        ref={queueRef}
        style={queueHeightStyle}
      >
        <div className="panel-heading">
          <div>
            <h2 id="queue-heading">{messages.queue.title}</h2>
            <p>
              {
                messages.queue.source[
                  playerState.controls.libraryStatus.activeSource
                ]
              }{" "}
              · {props.selectedClip?.title ?? messages.queue.empty}
            </p>
          </div>
          <button
            className="panel-icon-button"
            type="button"
            onClick={props.refreshLibrary}
            title={messages.queue.refresh}
            aria-label={messages.queue.refresh}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        <div className="library-summary">
          <MetricValue
            label={messages.queue.sourceLabel}
            value={
              messages.queue.source[
                playerState.controls.libraryStatus.activeSource
              ]
            }
          />
          <MetricValue
            label={messages.queue.readyAssets}
            value={String(playerState.controls.libraryStatus.readyCount)}
          />
          <MetricValue
            label={messages.queue.duplicateAssets}
            value={String(playerState.controls.libraryStatus.duplicateCount)}
          />
          <MetricValue
            label={messages.queue.errorAssets}
            value={String(playerState.controls.libraryStatus.errorCount)}
          />
        </div>
        <QueueSearchField
          clearLabel={messages.queue.clearSearch}
          label={messages.queue.search}
          value={props.queueSearchQuery}
          onChange={props.setQueueSearchQuery}
        />
        <div className="queue-toolbar">
          <button
            disabled={!props.visibleQueueClips.length}
            type="button"
            title={
              props.allQueueClipsSelected
                ? messages.queue.clearSelection
                : messages.queue.selectAll
            }
            onClick={props.toggleAllQueueClips}
          >
            <span>
              {props.allQueueClipsSelected
                ? messages.queue.clearSelection
                : messages.queue.selectAll}
            </span>
          </button>
          <button
            className="danger"
            disabled={!props.selectedQueueClipCount}
            type="button"
            title={messages.queue.removeSelected}
            onClick={props.removeSelectedFromPlaylist}
          >
            <Trash2 size={14} />
            <span>{messages.queue.removeSelected}</span>
            {props.selectedQueueClipCount ? (
              <strong>{props.selectedQueueClipCount}</strong>
            ) : null}
          </button>
        </div>
        <VirtualizedList
          className="clip-list"
          estimateSize={88}
          getItemKey={getQueueItemKey}
          items={queueItems}
          renderItem={renderQueueItem}
        />
      </section>
    </>
  );
}

function ControlLiveRuntime({
  active,
  beatClock,
  dispatchPlayerCommand,
  displays,
  messages,
  onSelectedDisplayChange,
  remoteStatus,
  selectedDisplayId,
  realtimeStore,
}: {
  active: boolean;
  beatClock: UseBeatClockResult;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  displays: DisplayInfo[];
  messages: Messages;
  onSelectedDisplayChange: (displayId: number) => void;
  remoteStatus: RemoteStatus | null;
  selectedDisplayId: number;
  realtimeStore: PlayerRealtimeStore;
}) {
  const livePlayerState = usePlayerRealtimeStore(realtimeStore);
  const visual = livePlayerState.visual;
  const targetDisplay =
    displays.find((display) => display.id === selectedDisplayId) ?? displays[0];
  useReactCommitProbe("control-live-runtime");

  return (
    <>
      <LiveCockpitOverview
        beatClock={beatClock}
        messages={messages}
        playerState={livePlayerState}
        remoteStatus={remoteStatus}
      />
      <LivePreviewVideoStage
        active={active && !livePlayerState.outputOpen}
        state={livePlayerState}
        messages={messages}
        loopGuardEnabled={!livePlayerState.outputOpen}
        onLayerError={(layer, message) =>
          dispatchPlayerCommand({
            type: "mark-layer-error",
            layer,
            message,
          })
        }
        onLoopLimit={() => dispatchPlayerCommand({ type: "loop-limit-next" })}
      />
      <LiveOutputControls
        displays={displays}
        messages={messages}
        selectedDisplayId={targetDisplay?.id ?? 0}
        onSelectedDisplayChange={onSelectedDisplayChange}
      />
      <LiveCountdown
        messages={messages}
        visual={visual}
        onToggleAutoplay={() =>
          dispatchPlayerCommand({
            type: "set-scheduler-settings",
            settings: { enabled: !visual.settings.enabled },
          })
        }
        onToggleShuffle={() =>
          dispatchPlayerCommand({
            type: "set-scheduler-settings",
            settings: { shuffle: !visual.settings.shuffle },
          })
        }
      />
    </>
  );
}
