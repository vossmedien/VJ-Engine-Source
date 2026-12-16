import {
  createInitialRuntimeHardeningState,
  type PartyModeName,
} from "./hardeningState";
import { appendLog } from "./playerLog";
import {
  nextSwitchBeat,
  sanitizeSchedulerSettings,
} from "./playerSchedulerSettings";
import type { PlayerCommand, PlayerState } from "./playerTypes";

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

  let changed = false;
  const providers = state.controls.providers.map((provider) => {
    if (provider.id !== providerId) {
      return provider;
    }

    changed = true;
    return { ...provider, enabled };
  });

  if (!changed) {
    return appendLog(state, "warn", `Unknown provider ignored: ${providerId}`);
  }

  return appendLog(
    {
      ...state,
      controls: { ...state.controls, providers },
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
  const hardening = state.hardening ?? createInitialRuntimeHardeningState();
  const startedMs = Date.parse(hardening.session.startedAt);
  const checkedMs = Date.parse(command.health.checkedAt);
  const uptimeSeconds =
    Number.isFinite(startedMs) && Number.isFinite(checkedMs)
      ? Math.max(0, Math.round((checkedMs - startedMs) / 1000))
      : hardening.session.uptimeSeconds;
  return {
    ...state,
    hardening: {
      ...hardening,
      health: command.health,
      watchdogs: command.watchdogs,
      session: {
        ...hardening.session,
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

function hasNetworkLock(state: PlayerState): boolean {
  return state.hardening.modes.offline || state.hardening.modes.safe;
}

function isNetworkProvider(providerId: string): boolean {
  return ["youtube", "pexels", "pixabay"].includes(providerId);
}
