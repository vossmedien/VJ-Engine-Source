import "../styles/remote.css";
import "../styles/remote-forms.css";
import "../styles/remote-ops.css";
import "../styles/remote-upload.css";
import "../styles/remote-mobile.css";
import "../styles/remote-ai.css";
import "../styles/remote-autopilot.css";
import "../styles/remote-create.css";
import "../styles/remote-create-activity.css";
import "../styles/remote-live.css";
import "../styles/remote-queue.css";
import "../styles/remote-system.css";
import "../styles/remote-track.css";
import "../styles/remote-event-sets.css";
import "../styles/delete-dialog.css";
import "../styles/toasts.css";
import "../styles/track-multiselect.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { formatMessage, type Locale, type Messages } from "../i18n";
import { useFreshPlaylistClipIds } from "../hooks/useFreshPlaylistClipIds";
import { useStableSchedulerCountdown } from "../hooks/useStableSchedulerCountdown";
import {
  detectNewLibraryClips,
  libraryClipIdsMissingFromPlaylist,
} from "../lib/libraryClipNotifications";
import type { MediaClip } from "../lib/player";
import {
  formatCountdownTime,
  schedulerCountdownState,
} from "../lib/schedulerCountdown";
import { RemoteCreatePanel } from "./RemoteCreatePanel";
import { RemoteEventSetPanel } from "./RemoteEventSetPanel";
import { RemoteLivePanel } from "./RemoteLivePanel";
import { RemoteQueuePanel } from "./RemoteQueuePanel";
import { RemoteSystemPanel } from "./RemoteSystemPanel";
import { RemoteHeader } from "./RemoteShellParts";
import { RemoteAppDialogs, type RemoteDeleteRequest } from "./RemoteAppDialogs";
import { RemoteNowStrip } from "./RemoteNowStrip";
import { RemoteTabNav } from "./RemoteTabNav";
import { REMOTE_TAB_ORDER, type RemoteTabId } from "./remoteTabOrder";
import {
  buildRemoteQueue,
  findClipById,
  libraryClipToastMessage,
} from "./remoteAppModel";
import { resolveSelectedDisplayId } from "./remoteOutputDisplay";
import { resetRemoteScrollPosition } from "./remoteScroll";
import { remoteMediaTabBadge } from "./remoteTabBadges";
import { readRemoteToken } from "./remoteTransport";
import { isRemoteVisibleClip, remoteVisibleClips } from "./remoteVisibleClips";
import { useRemoteCommands } from "./useRemoteCommands";
import { useRemoteTransportState } from "./useRemoteTransportState";

const EMPTY_MEDIA_CLIPS: MediaClip[] = [];
const EMPTY_DISPLAYS: DisplayInfo[] = [];

export function RemoteApp({
  locale,
  messages,
  onLocaleChange,
}: {
  locale: Locale;
  messages: Messages;
  onLocaleChange: (locale: Locale) => void;
}) {
  const token = useMemo(() => readRemoteToken(), []);
  const transport = useRemoteTransportState({ messages, token });
  const {
    aiJobs,
    error,
    httpReachable,
    payload,
    setError,
    setHttpReachable,
    setPayload,
    socketConnected,
  } = transport;
  const [activeTab, setActiveTab] = useState<RemoteTabId>("live");
  const remoteTabRefs = useRef(new Map<RemoteTabId, HTMLButtonElement>());
  const [selectedDisplayId, setSelectedDisplayId] = useState<number | null>(
    null,
  );
  const observedLibraryClipIdsRef = useRef<Set<string> | null>(null);
  const autoRefreshLibraryClipIdsRef = useRef<Set<string>>(new Set());
  const [queueDeleteRequest, setQueueDeleteRequest] =
    useState<RemoteDeleteRequest | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const playerState = payload?.playerState ?? null;
  const displays = payload?.displays ?? EMPTY_DISPLAYS;
  const connected = httpReachable || socketConnected;
  const libraryClips = useMemo(() => {
    if (!playerState) {
      return [];
    }

    const sourceClips = payload?.libraryClips?.length
      ? payload.libraryClips
      : playerState.playlist;
    return remoteVisibleClips(sourceClips);
  }, [payload?.libraryClips, playerState]);
  const pendingPlayNextAiJobs = useMemo(
    () =>
      aiJobs.filter(
        (job) =>
          job.playNext && (job.status === "queued" || job.status === "running"),
      ),
    [aiJobs],
  );
  const selectedOutputDisplayId = useMemo(
    () =>
      resolveSelectedDisplayId(
        displays,
        selectedDisplayId,
        playerState?.outputDisplayId ?? null,
      ),
    [displays, playerState?.outputDisplayId, selectedDisplayId],
  );

  const { feedback, isCommandPending, sendCommand, showFeedback } =
    useRemoteCommands({
      messages,
      observedLibraryClipIdsRef,
      playerState,
      setError,
      setHttpReachable,
      setPayload,
      token,
    });

  const changeActiveTab = useCallback((nextTab: RemoteTabId) => {
    resetRemoteScrollPosition();
    setActiveTab(nextTab);
  }, []);
  const moveRemoteTabFocus = useCallback(
    (index: number) => {
      const tabId =
        REMOTE_TAB_ORDER[
          (index + REMOTE_TAB_ORDER.length) % REMOTE_TAB_ORDER.length
        ];

      if (!tabId) return;
      changeActiveTab(tabId);
      remoteTabRefs.current.get(tabId)?.focus();
    },
    [changeActiveTab],
  );
  const handleRemoteTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        moveRemoteTabFocus(index + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        moveRemoteTabFocus(index - 1);
      } else if (event.key === "Home") {
        event.preventDefault();
        moveRemoteTabFocus(0);
      } else if (event.key === "End") {
        event.preventDefault();
        moveRemoteTabFocus(REMOTE_TAB_ORDER.length - 1);
      }
    },
    [moveRemoteTabFocus],
  );

  const removeFromRemotePlaylist = useCallback(
    async (clip: MediaClip) => {
      const removed = await sendCommand(
        {
          command: "remove-clip",
          clipId: clip.id,
        },
        messages.remote.feedback.removeClip,
      );

      if (removed) {
        setQueueDeleteRequest(null);
      }
    },
    [messages, sendCommand],
  );
  const removeRemotePlaylistClips = useCallback(
    async (clipIds: string[]) => {
      if (!clipIds.length) {
        return false;
      }

      return sendCommand(
        {
          command: "remove-clips",
          clipIds,
        },
        formatMessage(messages.queue.removeSelectedToastDetail, {
          count: clipIds.length,
        }),
      );
    },
    [messages, sendCommand],
  );

  const deleteRemoteLibraryClip = useCallback(
    async (clip: MediaClip) => {
      if (!clip.assetId) {
        await removeFromRemotePlaylist(clip);
        return;
      }

      const deleted = await sendCommand(
        {
          command: "delete-library-asset",
          assetId: clip.assetId,
        },
        formatMessage(messages.library.deleteToastDetail, {
          title: clip.title,
        }),
      );

      if (deleted) {
        setQueueDeleteRequest(null);
      }
    },
    [messages, removeFromRemotePlaylist, sendCommand],
  );

  const acceptRemoteLibraryClipReview = useCallback(
    async (clip: MediaClip) => {
      if (!clip.assetId) {
        return;
      }

      await sendCommand(
        {
          command: "accept-library-review",
          assetId: clip.assetId,
        },
        formatMessage(messages.library.reviewAcceptedToastDetail, {
          title: clip.title,
        }),
      );
    },
    [messages, sendCommand],
  );

  useEffect(() => {
    if (!payload?.libraryClips || !playerState) {
      return;
    }

    const result = detectNewLibraryClips(
      observedLibraryClipIdsRef.current,
      payload.libraryClips,
    );
    observedLibraryClipIdsRef.current = result.nextIds;

    if (!result.newClips.length) {
      return;
    }

    const toastMessage = libraryClipToastMessage(messages, result.newClips);
    const missingClipIds = libraryClipIdsMissingFromPlaylist(
      result.newClips,
      playerState.playlist,
    ).filter((id) => !autoRefreshLibraryClipIdsRef.current.has(id));

    if (missingClipIds.length) {
      for (const id of missingClipIds) {
        autoRefreshLibraryClipIdsRef.current.add(id);
      }

      void sendCommand({ command: "refresh-library" }, toastMessage).finally(
        () => {
          for (const id of missingClipIds) {
            autoRefreshLibraryClipIdsRef.current.delete(id);
          }
        },
      );
      return;
    }

    showFeedback("success", toastMessage);
  }, [messages, payload?.libraryClips, playerState, sendCommand, showFeedback]);

  useEffect(
    () => () => {
      autoRefreshLibraryClipIdsRef.current.clear();
    },
    [],
  );

  const beatClockState = payload?.beatClockState ?? null;
  const activeClipId = playerState
    ? playerState.layers[playerState.activeLayer].clipId
    : null;
  const playlistClips = playerState?.playlist ?? EMPTY_MEDIA_CLIPS;
  const freshPlaylistClipIds = useFreshPlaylistClipIds(playlistClips);
  const activePlaylistClip =
    playlistClips.find((clip) => clip.id === activeClipId) ?? null;
  const activeClip =
    activePlaylistClip && isRemoteVisibleClip(activePlaylistClip)
      ? activePlaylistClip
      : null;
  const cueLayer = playerState?.activeLayer === "A" ? "B" : "A";
  const cueClipId = playerState?.layers[cueLayer]?.clipId ?? null;
  const cuePlaylistClip =
    playlistClips.find((clip) => clip.id === cueClipId) ?? null;
  const cueClip =
    cuePlaylistClip &&
    cueClipId !== activeClipId &&
    isRemoteVisibleClip(cuePlaylistClip)
      ? cuePlaylistClip
      : null;
  const remoteQueue = buildRemoteQueue(playlistClips, activeClipId);
  const schedulerCountdown = useStableSchedulerCountdown(
    playerState?.visual ?? null,
  );
  const schedulerState = playerState
    ? schedulerCountdownState(playerState.visual)
    : "waiting";
  const schedulerCountdownLabel = schedulerCountdown
    ? `${schedulerCountdown.beatsRemaining} Beats · ${formatCountdownTime(
        schedulerCountdown.secondsRemaining,
      )}`
    : schedulerState === "manual-paused"
      ? messages.scheduler.countdownPaused
      : messages.scheduler.countdownWaiting;
  const autoplayEnabled = playerState?.visual.settings.enabled ?? false;
  const remoteBpm = beatClockState?.bpm ?? playerState?.visual.frame.bpm;
  const remoteConfidence =
    beatClockState?.confidence ?? playerState?.visual.frame.confidence ?? 0;
  const playRemoteClip = useCallback(
    async (clipId: string) => {
      const clip = findClipById(libraryClips, playlistClips, clipId);
      const played = await sendCommand(
        { command: "play-clip", clipId },
        clip
          ? formatMessage(messages.library.playToastDetail, {
              title: clip.title,
            })
          : undefined,
      );

      if (played) {
        changeActiveTab("live");
      }

      return played;
    },
    [changeActiveTab, libraryClips, messages, playlistClips, sendCommand],
  );
  const queueRemoteClipNext = useCallback(
    (clipId: string) => {
      const clip = findClipById(libraryClips, playlistClips, clipId);

      return sendCommand(
        { command: "queue-next", clipId },
        clip
          ? formatMessage(messages.library.queueToastDetail, {
              title: clip.title,
            })
          : undefined,
      );
    },
    [libraryClips, messages, playlistClips, sendCommand],
  );
  const moveRemoteClip = useCallback(
    (clipId: string, beforeClipId: string | null) => {
      const clip = findClipById(playlistClips, EMPTY_MEDIA_CLIPS, clipId);

      return sendCommand(
        { command: "reorder-clip", clipId, beforeClipId },
        clip
          ? formatMessage(messages.queue.reorderedToastDetail, {
              title: clip.title,
            })
          : messages.queue.reorderedToastTitle,
      );
    },
    [messages, playlistClips, sendCommand],
  );
  const handleRemoteUploadReady = useCallback(
    (file: UploadFileStatus) => {
      const toastMessage = formatMessage(messages.library.queueToastDetail, {
        title: file.name,
      });

      void sendCommand({ command: "refresh-library" }, toastMessage).finally(
        () => changeActiveTab("queue"),
      );
    },
    [changeActiveTab, messages, sendCommand],
  );
  const remoteMediaTab = remoteMediaTabBadge({
    label: messages.remote.tabs.queue,
    libraryCount: libraryClips.length,
    messages,
    playlistCount: playlistClips.length,
  });

  return (
    <main className="remote-shell">
      <div className="remote-app">
        <RemoteHeader
          connected={connected}
          messages={messages}
          onResetSession={() => setResetDialogOpen(true)}
        />

        {!token || error ? (
          <section className="remote-card">
            <h2>{messages.remote.title}</h2>
            <p>{error || messages.remote.unavailable}</p>
          </section>
        ) : null}

        {playerState ? (
          <>
            <RemoteNowStrip
              activeClip={activeClip}
              bpm={remoteBpm}
              connected={connected}
              countdownLabel={schedulerCountdownLabel}
              countdownProgress={schedulerCountdown?.progress ?? 0}
              messages={messages}
              nextClip={cueClip}
              outputOpen={playerState.outputOpen}
              transitionDurationMs={playerState.visual.crossfadeMs}
            />

            <RemoteTabNav
              activeTab={activeTab}
              locale={locale}
              mediaTab={remoteMediaTab}
              messages={messages}
              onChange={changeActiveTab}
              onKeyDown={handleRemoteTabKeyDown}
              registerTab={(tab, element) => {
                if (element) remoteTabRefs.current.set(tab, element);
                else remoteTabRefs.current.delete(tab);
              }}
            />

            {activeTab === "live" ? (
              <div
                aria-labelledby="remote-tab-live"
                id="remote-panel-live"
                role="tabpanel"
              >
                <RemoteLivePanel
                  autoplayEnabled={autoplayEnabled}
                  beatClockState={beatClockState}
                  messages={messages}
                  outputDisplayId={selectedOutputDisplayId}
                  playerState={playerState}
                  remoteConfidence={remoteConfidence}
                  schedulerCountdownLabel={schedulerCountdownLabel}
                  schedulerProgress={schedulerCountdown?.progress ?? 0}
                  isCommandPending={isCommandPending}
                  onCommand={sendCommand}
                />
              </div>
            ) : null}

            {activeTab === "queue" ? (
              <div
                aria-labelledby="remote-tab-queue"
                id="remote-panel-queue"
                role="tabpanel"
              >
                <RemoteQueuePanel
                  activeClip={activeClip}
                  activeClipId={activeClipId}
                  clips={remoteQueue}
                  freshClipIds={freshPlaylistClipIds}
                  libraryClips={libraryClips}
                  messages={messages}
                  pendingAiJobs={pendingPlayNextAiJobs}
                  playerState={playerState}
                  isCommandPending={isCommandPending}
                  onNext={() => sendCommand({ command: "next" })}
                  onPrevious={() => sendCommand({ command: "previous" })}
                  onPlayClip={playRemoteClip}
                  onQueueNext={queueRemoteClipNext}
                  onMoveClip={moveRemoteClip}
                  onRefreshLibrary={() =>
                    sendCommand({ command: "refresh-library" })
                  }
                  onAcceptReview={acceptRemoteLibraryClipReview}
                  onRemoveClip={(clip, source) =>
                    setQueueDeleteRequest({ clip, source })
                  }
                  onRemoveClips={removeRemotePlaylistClips}
                  token={token}
                />
              </div>
            ) : null}

            {activeTab === "create" ? (
              <div
                aria-labelledby="remote-tab-create"
                id="remote-panel-create"
                role="tabpanel"
              >
                <RemoteCreatePanel
                  beatClockState={beatClockState}
                  libraryClips={libraryClips}
                  messages={messages}
                  onUploadReady={handleRemoteUploadReady}
                  playlistClips={playerState.playlist}
                  token={token}
                />
              </div>
            ) : null}

            {activeTab === "sets" ? (
              <div
                aria-labelledby="remote-tab-sets"
                id="remote-panel-sets"
                role="tabpanel"
              >
                <RemoteEventSetPanel
                  locale={locale}
                  status={payload?.eventSets ?? null}
                  token={token}
                />
              </div>
            ) : null}

            {activeTab === "system" ? (
              <div
                aria-labelledby="remote-tab-system"
                id="remote-panel-system"
                role="tabpanel"
              >
                <RemoteSystemPanel
                  buildProvenance={payload?.buildProvenance}
                  displays={displays}
                  locale={locale}
                  messages={messages}
                  outputDisplayId={selectedOutputDisplayId}
                  playerState={playerState}
                  token={token}
                  isCommandPending={isCommandPending}
                  onCommand={sendCommand}
                  onOutputDisplayChange={setSelectedDisplayId}
                  onLocaleChange={onLocaleChange}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      <RemoteAppDialogs
        deleteRequest={queueDeleteRequest}
        deleting={
          queueDeleteRequest
            ? isCommandPending({
                assetId: queueDeleteRequest.clip.assetId ?? "",
                command: "delete-library-asset",
              })
            : false
        }
        feedback={feedback}
        messages={messages}
        onCancelDelete={() => setQueueDeleteRequest(null)}
        onCancelReset={() => setResetDialogOpen(false)}
        onConfirmReset={() => {
          setResetDialogOpen(false);
          void sendCommand(
            { command: "reset-session" },
            messages.queue.newSessionToastDetail,
          );
        }}
        onDeleteLibrary={() =>
          queueDeleteRequest
            ? void deleteRemoteLibraryClip(queueDeleteRequest.clip)
            : undefined
        }
        onRemovePlaylist={() =>
          queueDeleteRequest
            ? void removeFromRemotePlaylist(queueDeleteRequest.clip)
            : undefined
        }
        resetDialogOpen={resetDialogOpen}
      />
    </main>
  );
}
