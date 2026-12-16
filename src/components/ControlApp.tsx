import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import "../styles/video-stage.css";
import "../styles/operations.css";
import "../styles/operations-controls.css";
import "../styles/operations-runway.css";
import "../styles/autopilot.css";
import "../styles/autopilot-set-progress.css";
import "../styles/prompt-preview.css";
import "../styles/scheduler.css";
import "../styles/hardening.css";
import "../styles/control-workspace.css";
import "../styles/control-workspace-launch.css";
import "../styles/control-workspace-live-cockpit.css";
import "../styles/event-sets.css";
import "../styles/queue.css";
import "../styles/beat-clock.css";
import "../styles/live-countdown.css";
import "../styles/library.css";
import "../styles/library-track-links.css";
import "../styles/command-rail.css";
import "../styles/delete-dialog.css";
import "../styles/toasts.css";
import "../styles/track-multiselect.css";
import "../styles/music-sources.css";
import {
  CirclePlay,
  LibraryBig,
  MonitorUp,
  Music2,
  RotateCcw,
} from "lucide-react";
import { WorkspaceNav } from "./ControlWorkspaceNav";
import { buildWorkspaceNavItems } from "./controlWorkspaceItems";
import { useOperationFeedback } from "./useOperationFeedback";
import { HeaderOutputButton } from "./HeaderOutputButton";
import { LaunchGuide } from "./LaunchGuide";
import { OperationFeedbackList } from "./OperationFeedback";
import type { PlaylistDropTarget } from "./PlaylistClipRow";
import { ControlPlayerWorkspace } from "./ControlPlayerWorkspace";
import { ControlSupportPanels } from "./ControlSupportPanels";
import { eventSetMessages } from "./eventSetMessages";
import { QueueDeleteDialog } from "./QueueDeleteDialog";
import { QueueResetDialog } from "./QueueResetDialog";
import { useEventSetConnectionStatus } from "./useEventSetPanelController";
import { formatText } from "./operationFeedbackLogic";
import { useLocalMediaImport } from "./useLocalMediaImport";
import type { Locale, Messages } from "../i18n";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import type { BeatClockRealtimeStore } from "../hooks/useBeatClockRealtimeStore";
import { useFreshPlaylistClipIds } from "../hooks/useFreshPlaylistClipIds";
import { useReactCommitProbe } from "../hooks/useReactCommitProbe";
import { clipMatchesSearch } from "../lib/clipSearch";
import type { RuntimeStatus } from "../lib/runtime";
import { useLibraryNotifications } from "./useLibraryNotifications";
import type { MediaClip, PlayerCommand, PlayerState } from "../lib/player";
import {
  createPlayerRealtimeStore,
  type PlayerRealtimeStore,
} from "../lib/playerRealtimeStore";

type ControlAppProps = {
  buildProvenance: BuildProvenance | null;
  runtimeStatus: RuntimeStatus;
  playerState: PlayerState;
  libraryClips: MediaClip[];
  displays: DisplayInfo[];
  selectedDisplayId: number;
  onSelectedDisplayChange: (displayId: number) => void;
  beatClock: UseBeatClockResult;
  beatClockRealtimeStore: BeatClockRealtimeStore;
  remoteStatus: RemoteStatus | null;
  locale: Locale;
  messages: Messages;
  onLocaleChange: (locale: Locale) => void;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  resetPlaybackSession: () => Promise<unknown> | void;
  refreshLibrary: () => void;
  openOutput: (displayId?: number) => void;
  closeOutput: () => void;
  realtimeStore?: PlayerRealtimeStore;
};

export type DisplayInfo = {
  id: number;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
  primary: boolean;
};

export type WorkspaceId =
  "live" | "library" | "sets" | "music" | "automation" | "status" | "system";

export const ControlApp = memo(function ControlApp({
  buildProvenance,
  runtimeStatus,
  playerState,
  libraryClips,
  displays,
  selectedDisplayId,
  onSelectedDisplayChange,
  beatClock,
  beatClockRealtimeStore,
  remoteStatus,
  locale,
  messages,
  onLocaleChange,
  dispatchPlayerCommand,
  resetPlaybackSession,
  refreshLibrary,
  openOutput,
  closeOutput,
  realtimeStore,
}: ControlAppProps) {
  const [fallbackRealtimeStore] = useState(() =>
    createPlayerRealtimeStore(playerState),
  );
  const activeRealtimeStore = realtimeStore ?? fallbackRealtimeStore;
  useReactCommitProbe("control-shell");

  useLayoutEffect(() => {
    if (!realtimeStore) fallbackRealtimeStore.set(playerState);
  }, [fallbackRealtimeStore, playerState, realtimeStore]);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>("live");
  const eventSetConnected = useEventSetConnectionStatus();
  const [aiJobs, setAiJobs] = useState<AiVideoJobStatus[]>([]);
  const [queueDeleteClip, setQueueDeleteClip] = useState<MediaClip | null>(
    null,
  );
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [draggedClipId, setDraggedClipId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<PlaylistDropTarget | null>(null);
  const [selectedQueueClipIds, setSelectedQueueClipIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [queueSearchQuery, setQueueSearchQuery] = useState("");
  const freshPlaylistClipIds = useFreshPlaylistClipIds(playerState.playlist);
  const selectedClip =
    playerState.playlist.find(
      (clip) => clip.id === playerState.selectedClipId,
    ) ?? playerState.playlist[0];
  const targetDisplay =
    displays.find((display) => display.id === selectedDisplayId) ?? displays[0];
  const setText = eventSetMessages(locale);
  const workspaceItems = buildWorkspaceNavItems({
    beatClock,
    eventSetConnected,
    libraryClipCount: libraryClips.length,
    messages,
    playerState,
    setText,
  });
  const visibleActiveWorkspace = activeWorkspace;
  const activeWorkspaceItem =
    workspaceItems.find((item) => item.id === visibleActiveWorkspace) ??
    workspaceItems[0];
  const pendingPlayNextAiJobs = useMemo(
    () =>
      aiJobs.filter(
        (job) =>
          job.playNext && (job.status === "queued" || job.status === "running"),
      ),
    [aiJobs],
  );
  const visibleQueueClips = useMemo(
    () =>
      playerState.playlist.filter((clip) =>
        clipMatchesSearch(clip, queueSearchQuery),
      ),
    [playerState.playlist, queueSearchQuery],
  );
  const playlistClipIdSet = useMemo(
    () => new Set(playerState.playlist.map((clip) => clip.id)),
    [playerState.playlist],
  );
  const activeSelectedQueueClipIds = useMemo(
    () =>
      new Set(
        [...selectedQueueClipIds].filter((clipId) =>
          playlistClipIdSet.has(clipId),
        ),
      ),
    [playlistClipIdSet, selectedQueueClipIds],
  );
  const selectedQueueClipCount = activeSelectedQueueClipIds.size;
  const allQueueClipsSelected =
    visibleQueueClips.length > 0 &&
    visibleQueueClips.every((clip) => activeSelectedQueueClipIds.has(clip.id));
  const { addFeedback, dismissFeedback, feedbackItems } =
    useOperationFeedback(messages);
  const importLocalMedia = useLocalMediaImport(
    addFeedback,
    messages,
    setActiveWorkspace,
  );

  useLibraryNotifications(libraryClips, messages, addFeedback);

  const addLibrarySuccess = useCallback(
    (title: string, detail: string) =>
      addFeedback({ tone: "success", title, detail }),
    [addFeedback],
  );

  const queueLibraryClip = useCallback(
    (clip: MediaClip) => {
      dispatchPlayerCommand({ type: "queue-clip-next", clip });
      addLibrarySuccess(
        messages.library.queueToastTitle,
        formatText(messages.library.queueToastDetail, { title: clip.title }),
      );
    },
    [addLibrarySuccess, dispatchPlayerCommand, messages.library],
  );

  const queueLibraryClips = useCallback(
    (clips: MediaClip[]) => {
      dispatchPlayerCommand({ type: "queue-clips-next", clips });
      addLibrarySuccess(
        messages.library.queueToastTitle,
        formatText(messages.library.queueBatchToastDetail, {
          count: clips.length,
        }),
      );
    },
    [addLibrarySuccess, dispatchPlayerCommand, messages.library],
  );

  const playLibraryClip = useCallback(
    (clip: MediaClip) => {
      dispatchPlayerCommand({ type: "play-library-clip", clip });
      setActiveWorkspace("live");
      addLibrarySuccess(
        messages.library.playToastTitle,
        formatText(messages.library.playToastDetail, { title: clip.title }),
      );
    },
    [addLibrarySuccess, dispatchPlayerCommand, messages.library],
  );

  const reorderPlaylistClip = useCallback(
    (clipId: string, beforeClipId: string | null) => {
      if (clipId === beforeClipId) {
        return;
      }

      const clip = playerState.playlist.find((item) => item.id === clipId);

      dispatchPlayerCommand({
        type: "reorder-playlist",
        beforeClipId,
        clipId,
      });

      if (clip) {
        addFeedback({
          tone: "success",
          title: messages.queue.reorderedToastTitle,
          detail: formatText(messages.queue.reorderedToastDetail, {
            title: clip.title,
          }),
        });
      }
    },
    [addFeedback, dispatchPlayerCommand, messages.queue, playerState.playlist],
  );

  const removeFromPlaylist = useCallback(
    (clip: MediaClip) => {
      dispatchPlayerCommand({ type: "remove-clip", clipId: clip.id });
      setSelectedQueueClipIds((current) => {
        const next = new Set(current);
        next.delete(clip.id);
        return next;
      });
      setQueueDeleteClip(null);
      addFeedback({
        tone: "success",
        title: messages.library.playlistRemoveToastTitle,
        detail: formatText(messages.library.playlistRemoveToastDetail, {
          title: clip.title,
        }),
      });
    },
    [addFeedback, dispatchPlayerCommand, messages.library],
  );

  const removeSelectedFromPlaylist = useCallback(() => {
    const clipIds = [...activeSelectedQueueClipIds];

    if (!clipIds.length) {
      return;
    }

    if (!window.confirm(messages.queue.removeSelectedConfirm)) {
      return;
    }

    dispatchPlayerCommand({ type: "remove-clips", clipIds });
    setSelectedQueueClipIds(new Set());
    addFeedback({
      tone: "success",
      title: messages.queue.removeSelectedToastTitle,
      detail: formatText(messages.queue.removeSelectedToastDetail, {
        count: clipIds.length,
      }),
    });
  }, [
    activeSelectedQueueClipIds,
    addFeedback,
    dispatchPlayerCommand,
    messages.queue,
  ]);

  const toggleQueueClipSelection = useCallback((clipId: string) => {
    setSelectedQueueClipIds((current) => {
      const next = new Set(current);

      if (next.has(clipId)) {
        next.delete(clipId);
      } else {
        next.add(clipId);
      }

      return next;
    });
  }, []);

  const toggleAllQueueClips = useCallback(() => {
    setSelectedQueueClipIds(
      allQueueClipsSelected
        ? new Set()
        : new Set([
            ...activeSelectedQueueClipIds,
            ...visibleQueueClips.map((clip) => clip.id),
          ]),
    );
  }, [allQueueClipsSelected, activeSelectedQueueClipIds, visibleQueueClips]);

  const startNewSession = useCallback(() => {
    void Promise.resolve(resetPlaybackSession()).then(() => {
      setSelectedQueueClipIds(new Set());
      setQueueDeleteClip(null);
      setResetDialogOpen(false);
      addFeedback({
        tone: "success",
        title: messages.queue.newSessionToastTitle,
        detail: messages.queue.newSessionToastDetail,
      });
    });
  }, [addFeedback, messages.queue, resetPlaybackSession]);

  const deleteFromLibrary = useCallback(
    (clip: MediaClip) => {
      if (!clip.assetId || !window.vjEngine) {
        removeFromPlaylist(clip);
        return;
      }

      void window.vjEngine.deleteLibraryAsset(clip.assetId).then(() => {
        refreshLibrary();
        setQueueDeleteClip(null);
        addFeedback({
          tone: "success",
          title: messages.library.deleteToastTitle,
          detail: formatText(messages.library.deleteToastDetail, {
            title: clip.title,
          }),
        });
      });
    },
    [addFeedback, messages.library, refreshLibrary, removeFromPlaylist],
  );

  useEffect(() => {
    if (!window.vjEngine) {
      return;
    }

    let cancelled = false;
    const loadJobs = () => {
      void window.vjEngine?.listAiVideoJobs().then((jobs) => {
        if (!cancelled) {
          setAiJobs(jobs);
        }
      });
    };
    const timer = window.setInterval(loadJobs, 2000);
    loadJobs();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <main className="app-shell control-shell">
      <section className="control-surface" aria-labelledby="app-title">
        <header className="control-header">
          <div className="brand-lockup">
            <span aria-hidden="true" className="brand-mark">
              <CirclePlay size={18} />
            </span>
            <div>
              <h1 id="app-title">{messages.app.title}</h1>
              <p>{messages.launch.brand}</p>
            </div>
          </div>
          <div
            className="session-status"
            aria-label={messages.cockpit.statusLabel}
          >
            <span className="session-status-live">{messages.launch.live}</span>
            <span>
              <LibraryBig size={14} /> {messages.launch.library}:{" "}
              {libraryClips.length
                ? `${libraryClips.length} ${messages.launch.ready}`
                : messages.launch.empty}
            </span>
            <span>
              <Music2 size={14} /> {messages.launch.music}:{" "}
              {beatClock.state.bpm
                ? `${Math.round(beatClock.state.bpm)} BPM`
                : messages.launch.disconnected}
            </span>
            <span>
              <MonitorUp size={14} /> {messages.launch.output}:{" "}
              {playerState.outputOpen
                ? messages.launch.ready
                : messages.launch.empty}
            </span>
          </div>
          <div className="header-actions">
            <button
              className="icon-button"
              title={messages.queue.newSessionConfirm}
              type="button"
              onClick={() => setResetDialogOpen(true)}
            >
              <RotateCcw size={18} />
              <span>{messages.queue.newSession}</span>
            </button>
            <HeaderOutputButton
              closeOutput={closeOutput}
              messages={messages}
              openOutput={openOutput}
              outputOpen={playerState.outputOpen}
              selectedDisplayId={targetDisplay?.id}
            />
          </div>
        </header>
        <div className="control-toast-layer">
          <OperationFeedbackList
            feedbackItems={feedbackItems}
            messages={messages}
            onDismiss={dismissFeedback}
          />
        </div>

        <div
          className="workspace-shell"
          data-active-workspace={visibleActiveWorkspace}
        >
          <aside className="workspace-sidebar">
            <p className="workspace-nav-title">
              {messages.workspaces.navigation}
            </p>
            <WorkspaceNav
              activeWorkspace={visibleActiveWorkspace}
              items={workspaceItems}
              label={messages.workspaces.navigation}
              onChange={setActiveWorkspace}
            />
          </aside>

          <section
            aria-labelledby={`workspace-tab-${visibleActiveWorkspace}`}
            className="workspace-main"
            id="workspace-panel"
            role="tabpanel"
          >
            <div className="workspace-heading">
              <div>
                <h2 id="workspace-title">{activeWorkspaceItem.label}</h2>
                <p>{activeWorkspaceItem.description}</p>
              </div>
              <span
                className={`workspace-meta ${activeWorkspaceItem.metaTone ?? "neutral"}`}
              >
                {activeWorkspaceItem.meta}
              </span>
            </div>

            {visibleActiveWorkspace === "live" &&
            libraryClips.length === 0 &&
            playerState.playlist.length === 0 ? (
              <LaunchGuide
                messages={messages}
                onImport={() => void importLocalMedia()}
              />
            ) : null}

            <div className="player-grid">
              {visibleActiveWorkspace === "live" ? (
                <ControlPlayerWorkspace
                  active={visibleActiveWorkspace === "live"}
                  allQueueClipsSelected={allQueueClipsSelected}
                  beatClock={beatClock}
                  dispatchPlayerCommand={dispatchPlayerCommand}
                  displays={displays}
                  draggedClipId={draggedClipId}
                  dropTarget={dropTarget}
                  freshPlaylistClipIds={freshPlaylistClipIds}
                  messages={messages}
                  onSelectedDisplayChange={onSelectedDisplayChange}
                  pendingAiJobs={pendingPlayNextAiJobs}
                  playerState={playerState}
                  queueSearchQuery={queueSearchQuery}
                  remoteStatus={remoteStatus}
                  refreshLibrary={refreshLibrary}
                  removeSelectedFromPlaylist={removeSelectedFromPlaylist}
                  reorderPlaylistClip={reorderPlaylistClip}
                  selectedClip={selectedClip}
                  selectedDisplayId={selectedDisplayId}
                  selectedQueueClipCount={selectedQueueClipCount}
                  selectedQueueClipIds={activeSelectedQueueClipIds}
                  setDraggedClipId={setDraggedClipId}
                  setDropTarget={setDropTarget}
                  setQueueDeleteClip={setQueueDeleteClip}
                  setQueueSearchQuery={setQueueSearchQuery}
                  toggleAllQueueClips={toggleAllQueueClips}
                  toggleQueueClipSelection={toggleQueueClipSelection}
                  realtimeStore={activeRealtimeStore}
                  visibleQueueClips={visibleQueueClips}
                />
              ) : null}

              <ControlSupportPanels
                activeWorkspace={visibleActiveWorkspace}
                addFeedback={addFeedback}
                beatClock={beatClock}
                beatClockRealtimeStore={beatClockRealtimeStore}
                buildProvenance={buildProvenance}
                dispatchPlayerCommand={dispatchPlayerCommand}
                displays={displays}
                libraryClips={libraryClips}
                locale={locale}
                messages={messages}
                onLocaleChange={onLocaleChange}
                onSelectedDisplayChange={onSelectedDisplayChange}
                playLibraryClip={playLibraryClip}
                playerState={playerState}
                queueLibraryClip={queueLibraryClip}
                queueLibraryClips={queueLibraryClips}
                refreshLibrary={refreshLibrary}
                remoteStatus={remoteStatus}
                runtimeStatus={runtimeStatus}
                selectedDisplayId={selectedDisplayId}
                realtimeStore={activeRealtimeStore}
              />
            </div>
          </section>
        </div>
        {queueDeleteClip ? (
          <QueueDeleteDialog
            clip={queueDeleteClip}
            messages={messages}
            onCancel={() => setQueueDeleteClip(null)}
            onDeleteLibrary={() => deleteFromLibrary(queueDeleteClip)}
            onRemovePlaylist={() => removeFromPlaylist(queueDeleteClip)}
          />
        ) : null}
        {resetDialogOpen ? (
          <QueueResetDialog
            messages={messages}
            onCancel={() => setResetDialogOpen(false)}
            onConfirm={startNewSession}
          />
        ) : null}
      </section>
    </main>
  );
});
