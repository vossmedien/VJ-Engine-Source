import { createInitialVisualSyncState } from "./scheduler";
import { createInitialRuntimeHardeningState } from "./hardening";
import { createPlaybackHistory } from "./playbackHistory";
import {
  takeFreshNextClip,
  takeNextClip,
  takePreviousClip,
} from "./playerAdvance";
import {
  enqueueClip,
  playClipFromQueue,
  playLibraryClip,
  queueClipNext,
  queueClipsNext,
  removeClipFromQueue,
  removeClipsFromQueue,
  replacePlaylist,
  reorderPlaylist,
} from "./playerQueue";
import { appendLog, createTelemetryEvent } from "./playerLog";
import { createLayerState } from "./playerLayer";
import type { MediaClip, PlayerCommand, PlayerState } from "./playerTypes";
import {
  applyBlackout,
  applyCrossfade,
  applyEnergy,
  applyPartyMode,
  applyProviderToggle,
  applySchedulerSettings,
  applySchedulerSwitch,
  applySensitivity,
  applyStyle,
  applyTrackContext,
  assignClipToLayer,
  banCurrentClip,
  createInitialOperatorControls,
  ensurePlaybackHistoryState,
  recordOutputRecovery,
  updateHardeningRuntime,
  updateVisualFrame,
  updateWarmupStatus,
} from "./playerStateOps";
export type {
  LayerKey,
  LayerStatus,
  LibraryStatus,
  MediaClip,
  OperatorControls,
  PlayerCommand,
  PlayerState,
  ProviderToggle,
  SchedulerTrackContext,
  TelemetryEvent,
  VideoLayerState,
  VisualStyle,
} from "./playerTypes";
export function createInitialPlayerState(playlist: MediaClip[]): PlayerState {
  const firstClip = playlist[0] ?? null;
  const secondClip = playlist[1] ?? firstClip;

  return {
    playlist,
    selectedClipId: firstClip?.id ?? null,
    playing: true,
    outputOpen: false,
    outputDisplayId: null,
    crossfade: 0,
    activeLayer: "A",
    layers: {
      A: createLayerState("A", firstClip?.id ?? null),
      B: createLayerState("B", secondClip?.id ?? null),
    },
    visual: createInitialVisualSyncState(),
    controls: createInitialOperatorControls(playlist),
    playbackHistory: createPlaybackHistory(firstClip),
    hardening: createInitialRuntimeHardeningState(),
    logs: [createTelemetryEvent("info", "Player state initialized.")],
  };
}

export function reducePlayerState(
  state: PlayerState,
  command: PlayerCommand,
): PlayerState {
  state = ensurePlaybackHistoryState(state);

  switch (command.type) {
    case "set-playing":
      return appendLog(
        {
          ...state,
          playing: command.playing,
        },
        "info",
        command.playing ? "Playback started." : "Playback paused.",
      );

    case "select-clip":
      if (!state.playlist.some((clip) => clip.id === command.clipId)) {
        return appendLog(
          state,
          "warn",
          `Unknown clip ignored: ${command.clipId}`,
        );
      }

      return {
        ...appendLog(state, "info", `Selected clip ${command.clipId}.`),
        selectedClipId: command.clipId,
      };

    case "assign-layer":
      return assignClipToLayer(state, command.layer, command.clipId);

    case "next":
      return takeNextClip(state);

    case "loop-limit-next":
      return takeFreshNextClip(state);

    case "previous":
      return takePreviousClip(state);

    case "set-crossfade":
      return applyCrossfade(state, command.value);

    case "set-blackout":
      return applyBlackout(state, command.enabled);

    case "set-style":
      return applyStyle(state, command.style);

    case "set-energy":
      return applyEnergy(state, command.value);

    case "set-sensitivity":
      return applySensitivity(state, command.value);

    case "set-track-context":
      return applyTrackContext(state, command.context);

    case "play-clip":
      return playClipFromQueue(state, command.clipId, {
        appendLog,
        createLayerState,
      });

    case "enqueue-clip":
      return enqueueClip(state, command.clip, { appendLog });

    case "play-library-clip":
      return playLibraryClip(state, command.clip, {
        appendLog,
        createLayerState,
      });

    case "queue-clip-next":
      return queueClipNext(state, command.clip, { appendLog });

    case "queue-clips-next":
      return queueClipsNext(state, command.clips, { appendLog });

    case "remove-clip":
      return removeClipFromQueue(state, command.clipId, {
        appendLog,
        createLayerState,
      });

    case "remove-clips":
      return removeClipsFromQueue(state, command.clipIds, {
        appendLog,
        createLayerState,
      });

    case "reorder-playlist":
      return reorderPlaylist(state, command.clipId, command.beforeClipId, {
        appendLog,
      });

    case "set-provider-enabled":
      return applyProviderToggle(state, command.providerId, command.enabled);

    case "ban-current-clip":
      return banCurrentClip(state);

    case "set-party-mode":
      return applyPartyMode(state, command.mode, command.enabled);

    case "update-hardening-runtime":
      return updateHardeningRuntime(state, command);

    case "mark-warmup-status":
      return updateWarmupStatus(state, command);

    case "record-output-recovery":
      return recordOutputRecovery(state, command.reason);

    case "replace-playlist":
      return replacePlaylist(state, command.playlist, command.libraryStatus, {
        appendLog,
        createLayerState,
      });

    case "set-scheduler-settings":
      return applySchedulerSettings(state, command.settings);

    case "scheduler-frame":
      return updateVisualFrame(state, command);

    case "scheduler-switch":
      return applySchedulerSwitch(state, command);

    case "mark-layer-error":
      return {
        ...appendLog(
          state,
          "error",
          `Layer ${command.layer} failed: ${command.message}`,
        ),
        hardening: {
          ...state.hardening,
          session: {
            ...state.hardening.session,
            layerErrors: state.hardening.session.layerErrors + 1,
          },
        },
        layers: {
          ...state.layers,
          [command.layer]: {
            ...state.layers[command.layer],
            status: "error",
            error: command.message,
          },
        },
      };

    case "mark-output-open":
      return appendLog(
        {
          ...state,
          outputOpen: command.open,
          outputDisplayId: command.open ? (command.displayId ?? null) : null,
        },
        "info",
        command.open ? "Output window opened." : "Output window closed.",
      );
  }
}

export { activeClipForLayer } from "./playerStateOps";

export function hasPlayerStateShape(value: unknown): value is PlayerState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<PlayerState>;
  return (
    Array.isArray(candidate.playlist) &&
    typeof candidate.playing === "boolean" &&
    typeof candidate.crossfade === "number" &&
    (candidate.activeLayer === "A" || candidate.activeLayer === "B") &&
    typeof candidate.layers === "object" &&
    candidate.layers !== null &&
    typeof candidate.visual === "object" &&
    candidate.visual !== null &&
    typeof candidate.controls === "object" &&
    candidate.controls !== null &&
    typeof candidate.hardening === "object" &&
    candidate.hardening !== null
  );
}
