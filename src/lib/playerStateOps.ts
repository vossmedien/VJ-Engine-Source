import {
  buildLayerPlaybackRates,
  nextSwitchBeat,
  sanitizeSchedulerSettings,
} from "./scheduler";
import { type PartyModeName } from "./hardening";
import { recordPlaybackHistory } from "./playbackHistory";
import { appendLog } from "./playerLog";
import { armManualScheduler } from "./playerQueue";
import { buildAdjacentClipState } from "./playerAdvance";
import { createLayerState } from "./playerLayer";
import { trackContextKey } from "./playerTrackContext";
import type {
  LayerKey,
  MediaClip,
  OperatorControls,
  PlayerCommand,
  PlayerState,
  SchedulerSettings,
  SchedulerTrackContext,
  VisualStyle,
} from "./playerTypes";

export function activeClipForLayer(
  state: PlayerState,
  layer: LayerKey,
): MediaClip | null {
  const clipId = state.layers[layer].clipId;
  return clipId
    ? (state.playlist.find((clip) => clip.id === clipId) ?? null)
    : null;
}

export function createInitialOperatorControls(
  playlist: MediaClip[],
): OperatorControls {
  const playableCount = playlist.filter(
    (clip) => clip.source !== "diagnostic",
  ).length;

  return {
    style: "techno",
    energy: 0.78,
    sensitivity: 0.94,
    blackout: false,
    trackContext: null,
    bannedClipIds: [],
    providers: [
      { id: "local-folder", name: "Local Folder", enabled: true },
      { id: "youtube", name: "YouTube", enabled: false },
      { id: "pexels", name: "Pexels", enabled: false },
      { id: "pixabay", name: "Pixabay", enabled: false },
    ],
    libraryStatus: {
      readyCount: playableCount,
      duplicateCount: 0,
      errorCount: playlist.length - playableCount,
      networkRequired: false,
      discoveryStatus: "idle",
      activeSource: "library",
    },
  };
}

export function assignClipToLayer(
  state: PlayerState,
  layer: LayerKey,
  clipId: string,
): PlayerState {
  const clip = state.playlist.find((item) => item.id === clipId);

  if (!clip) {
    return appendLog(state, "warn", `Cannot assign unknown clip: ${clipId}`);
  }

  return appendLog(
    recordPlaybackHistory(
      armManualScheduler({
        ...state,
        playing: true,
        selectedClipId: clipId,
        crossfade: layer === "B" ? 1 : 0,
        activeLayer: layer,
        layers: {
          ...state.layers,
          [layer]: createLayerState(layer, clipId),
        },
      }),
      clip,
    ),
    "info",
    `Loaded ${clipId} into Layer ${layer}.`,
  );
}

export function applyCrossfade(state: PlayerState, value: number): PlayerState {
  const crossfade = clamp01(value);
  const activeLayer = crossfade >= 0.5 ? "B" : "A";

  return {
    ...state,
    crossfade,
    activeLayer,
  };
}

export function applyBlackout(
  state: PlayerState,
  enabled: boolean,
): PlayerState {
  return appendLog(
    {
      ...state,
      controls: {
        ...state.controls,
        blackout: enabled,
      },
    },
    "info",
    enabled ? "Blackout enabled." : "Blackout disabled.",
  );
}

export function applyStyle(
  state: PlayerState,
  style: VisualStyle,
): PlayerState {
  return appendLog(
    {
      ...state,
      controls: {
        ...state.controls,
        style,
      },
    },
    "info",
    `Visual style set to ${style}.`,
  );
}

export function applyEnergy(state: PlayerState, value: number): PlayerState {
  const energy = clamp01(value);
  const visualSettings = sanitizeSchedulerSettings({
    ...state.visual.settings,
    effectIntensity: energy,
  });

  return appendLog(
    {
      ...state,
      visual: {
        ...state.visual,
        settings: visualSettings,
      },
      controls: {
        ...state.controls,
        energy,
      },
    },
    "info",
    `Remote energy set to ${Math.round(energy * 100)}.`,
  );
}

export function applySensitivity(
  state: PlayerState,
  value: number,
): PlayerState {
  const sensitivity = clamp01(value);
  const visualSettings = sanitizeSchedulerSettings({
    ...state.visual.settings,
    sensitivity,
  });

  return appendLog(
    {
      ...state,
      visual: {
        ...state.visual,
        settings: visualSettings,
      },
      controls: {
        ...state.controls,
        sensitivity,
      },
    },
    "info",
    `Remote sensitivity set to ${Math.round(sensitivity * 100)}.`,
  );
}

export function applyTrackContext(
  state: PlayerState,
  context: SchedulerTrackContext | null,
): PlayerState {
  const currentKey = trackContextKey(state.controls.trackContext);
  const nextKey = trackContextKey(context);
  const changed = Boolean(context && currentKey !== nextKey);
  const visual = !context
    ? {
        ...state.visual,
        pendingTrackContextKey: null,
      }
    : changed
      ? {
          ...state.visual,
          pendingTrackContextKey: nextKey,
          nextSwitchBeat: nextSwitchBeat(
            state.visual.frame.beatIndex,
            Math.min(state.visual.settings.intervalBeats, 16),
          ),
          message: "Track context changed; scheduler rearmed.",
        }
      : {
          ...state.visual,
          pendingTrackContextKey: state.visual.pendingTrackContextKey ?? null,
        };

  return appendLog(
    {
      ...state,
      visual,
      controls: {
        ...state.controls,
        trackContext: context,
      },
    },
    "info",
    context
      ? `Scheduler track context set to ${context.title}.`
      : "Scheduler track context cleared.",
  );
}

export function applyProviderToggle(
  state: PlayerState,
  providerId: string,
  enabled: boolean,
): PlayerState {
  if (enabled && isNetworkProvider(providerId) && hasNetworkLock(state)) {
    return appendLog(
      state,
      "warn",
      `${providerId} provider blocked by Party Mode.`,
    );
  }

  const providers = state.controls.providers.map((provider) =>
    provider.id === providerId ? { ...provider, enabled } : provider,
  );
  const changed = providers.some(
    (provider, index) => provider !== state.controls.providers[index],
  );

  if (!changed) {
    return appendLog(state, "warn", `Unknown provider ignored: ${providerId}`);
  }

  return appendLog(
    {
      ...state,
      controls: {
        ...state.controls,
        providers,
      },
    },
    "info",
    `${providerId} provider ${enabled ? "enabled" : "disabled"}.`,
  );
}

export function applyPartyMode(
  state: PlayerState,
  mode: PartyModeName,
  enabled: boolean,
): PlayerState {
  const modes = { ...state.hardening.modes, [mode]: enabled };
  const networkLocked = modes.offline || modes.safe;
  const providers = networkLocked
    ? state.controls.providers.map((provider) =>
        isNetworkProvider(provider.id)
          ? { ...provider, enabled: false }
          : provider,
      )
    : state.controls.providers;
  const settings = modes.lowResource
    ? sanitizeSchedulerSettings({
        ...state.visual.settings,
        intervalBeats:
          state.visual.settings.intervalBeats < 128
            ? 128
            : state.visual.settings.intervalBeats,
        effectIntensity: Math.min(state.visual.settings.effectIntensity, 0.35),
        sensitivity: Math.min(state.visual.settings.sensitivity, 0.55),
        maxPlaybackRate: Math.min(state.visual.settings.maxPlaybackRate, 1.08),
        minPlaybackRate: Math.max(state.visual.settings.minPlaybackRate, 0.92),
      })
    : state.visual.settings;

  return appendLog(
    {
      ...state,
      visual: {
        ...state.visual,
        settings,
        nextSwitchBeat: nextSwitchBeat(
          state.visual.frame.beatIndex,
          settings.intervalBeats,
        ),
      },
      controls: {
        ...state.controls,
        providers,
        energy: settings.effectIntensity,
        sensitivity: settings.sensitivity,
      },
      hardening: {
        ...state.hardening,
        modes,
      },
    },
    "info",
    `Party Mode ${mode} ${enabled ? "enabled" : "disabled"}.`,
  );
}

export function updateHardeningRuntime(
  state: PlayerState,
  command: Extract<PlayerCommand, { type: "update-hardening-runtime" }>,
): PlayerState {
  const startedMs = Date.parse(state.hardening.session.startedAt);
  const checkedMs = Date.parse(command.health.checkedAt);
  const uptimeSeconds =
    Number.isFinite(startedMs) && Number.isFinite(checkedMs)
      ? Math.max(0, Math.round((checkedMs - startedMs) / 1000))
      : state.hardening.session.uptimeSeconds;

  return {
    ...state,
    hardening: {
      ...state.hardening,
      health: command.health,
      watchdogs: command.watchdogs,
      session: {
        ...state.hardening.session,
        uptimeSeconds,
        remoteClients: command.remoteClients,
      },
    },
  };
}

export function updateWarmupStatus(
  state: PlayerState,
  command: Extract<PlayerCommand, { type: "mark-warmup-status" }>,
): PlayerState {
  return {
    ...state,
    hardening: {
      ...state.hardening,
      warmup: {
        status: command.status,
        warmedClipIds: Array.from(new Set(command.warmedClipIds)).slice(0, 8),
        targetClipCount: Math.max(0, command.targetClipCount),
        message: command.message,
      },
    },
  };
}

export function recordOutputRecovery(
  state: PlayerState,
  reason: string,
): PlayerState {
  return appendLog(
    {
      ...state,
      hardening: {
        ...state.hardening,
        session: {
          ...state.hardening.session,
          outputRecoveries: state.hardening.session.outputRecoveries + 1,
        },
      },
    },
    "warn",
    `Output renderer recovered after ${reason}.`,
  );
}

export function banCurrentClip(state: PlayerState): PlayerState {
  const activeClipId = state.layers[state.activeLayer].clipId;

  if (!activeClipId) {
    return appendLog(state, "warn", "No active clip to ban.");
  }

  const bannedClipIds = Array.from(
    new Set([...state.controls.bannedClipIds, activeClipId]),
  );
  const updatedState = {
    ...state,
    controls: {
      ...state.controls,
      bannedClipIds,
    },
  };
  const switchedState = buildAdjacentClipState(updatedState, 1) ?? updatedState;
  const clip = state.playlist.find((item) => item.id === activeClipId);

  return appendLog(
    switchedState,
    "warn",
    `Banned current clip ${clip?.title ?? activeClipId}.`,
  );
}

export function applySchedulerSettings(
  state: PlayerState,
  settings: Partial<SchedulerSettings>,
): PlayerState {
  const nextSettings = sanitizeSchedulerSettings({
    ...state.visual.settings,
    ...settings,
  });

  return appendLog(
    {
      ...state,
      visual: {
        ...state.visual,
        settings: nextSettings,
        nextSwitchBeat: nextSwitchBeat(
          state.visual.frame.beatIndex,
          nextSettings.intervalBeats,
        ),
        message: nextSettings.enabled
          ? "Beat scheduler armed."
          : "Beat scheduler disabled.",
      },
      controls: {
        ...state.controls,
        energy: nextSettings.effectIntensity,
        sensitivity: nextSettings.sensitivity,
      },
    },
    "info",
    nextSettings.enabled
      ? "Beat scheduler settings updated."
      : "Beat scheduler disabled.",
  );
}

export function updateVisualFrame(
  state: PlayerState,
  command: Extract<PlayerCommand, { type: "scheduler-frame" }>,
): PlayerState {
  const currentBeat = Math.max(0, Math.floor(command.frame.beatIndex));
  const lastSwitchBeat =
    state.visual.lastSwitchBeat !== null &&
    state.visual.lastSwitchBeat > currentBeat
      ? null
      : state.visual.lastSwitchBeat;

  return {
    ...state,
    visual: {
      ...state.visual,
      frame: command.frame,
      layerPlaybackRates: command.playbackRates,
      crossfadeMs: command.crossfadeMs,
      lastSwitchBeat,
      nextSwitchBeat: command.nextSwitchBeat,
      status: command.frame.mode,
      message: command.message,
    },
  };
}

export function applySchedulerSwitch(
  state: PlayerState,
  command: Extract<PlayerCommand, { type: "scheduler-switch" }>,
): PlayerState {
  if (state.visual.lastSwitchBeat === command.beatIndex) {
    return appendLog(
      state,
      "info",
      `Ignored duplicate scheduler switch on beat ${command.beatIndex}.`,
    );
  }

  const nextState = buildAdjacentClipState(state, 1, {
    avoidRecent: true,
    preferContext: Boolean(state.controls.trackContext),
    respectProviderFilters: false,
    shuffle: state.visual.settings.shuffle,
    trackContext: state.controls.trackContext,
    respectTrackLocks: Boolean(state.controls.trackContext),
    allowPreloadedFallback: true,
  });

  if (!nextState) {
    return appendLog(
      state,
      "warn",
      "Scheduler could not find a playable clip.",
    );
  }

  const clip = nextState.playlist.find(
    (item) => item.id === nextState.selectedClipId,
  );
  const playbackRates = buildLayerPlaybackRates(
    {
      A: activeClipForLayer(nextState, "A"),
      B: activeClipForLayer(nextState, "B"),
    },
    command.frame.bpm,
    nextState.visual.settings,
  );

  return appendLog(
    {
      ...nextState,
      visual: {
        ...nextState.visual,
        frame: command.frame,
        layerPlaybackRates: playbackRates,
        crossfadeMs: command.crossfadeMs,
        lastSwitchBeat: command.beatIndex,
        nextSwitchBeat: command.nextSwitchBeat,
        switchCount: nextState.visual.switchCount + 1,
        status: command.frame.mode,
        message: command.reason,
      },
      hardening: {
        ...nextState.hardening,
        session: {
          ...nextState.hardening.session,
          schedulerSwitches: nextState.hardening.session.schedulerSwitches + 1,
        },
      },
    },
    "info",
    `Scheduler switched to ${clip?.title ?? "next clip"} on beat ${command.beatIndex}.`,
  );
}

export function ensurePlaybackHistoryState(state: PlayerState): PlayerState {
  return state.playbackHistory
    ? state
    : recordPlaybackHistory(
        state,
        activeClipForLayer(state, state.activeLayer),
      );
}

export function hasNetworkLock(state: PlayerState): boolean {
  return state.hardening.modes.offline || state.hardening.modes.safe;
}

export function isNetworkProvider(providerId: string): boolean {
  return ["youtube", "pexels", "pixabay"].includes(providerId);
}

export function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
