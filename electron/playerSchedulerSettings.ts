import type {
  LayerKey,
  SchedulerSettings,
  VisualEffectUniforms,
  VisualSyncState,
} from "./playerTypes";

export const defaultSchedulerSettings: SchedulerSettings = {
  enabled: true,
  shuffle: false,
  intervalBeats: 128,
  crossfadeBeats: 4,
  minConfidence: 0.58,
  minPlaybackRate: 1,
  maxPlaybackRate: 1,
  maxClipLoops: 1,
  effectIntensity: 0.68,
  sensitivity: 0.82,
  antiStrobe: true,
};

const idleUniforms: VisualEffectUniforms = {
  low: 0,
  mid: 0,
  high: 0,
  energy: 0,
  pulse: 0,
  flash: 0,
  bloom: 0,
  contrast: 1,
  saturation: 1,
  hueRotateDeg: 0,
};

export function createInitialVisualSyncState(): VisualSyncState {
  return {
    settings: defaultSchedulerSettings,
    frame: {
      atMs: 0,
      mode: "idle",
      bpm: null,
      beatIndex: 0,
      phase: 0,
      confidence: 0,
      uniforms: idleUniforms,
    },
    layerPlaybackRates: { A: 1, B: 1 },
    crossfadeMs: 1800,
    playlistAnchorClipId: null,
    pendingTrackContextKey: null,
    lastSwitchBeat: null,
    nextSwitchBeat: defaultSchedulerSettings.intervalBeats,
    switchCount: 0,
    status: "idle",
    message: "Beat scheduler waiting for clock.",
  };
}

export function sanitizeSchedulerSettings(
  settings: Partial<SchedulerSettings>,
): SchedulerSettings {
  const intervalBeats = [4, 8, 16, 32, 64, 128, 256, 512].includes(
    Number(settings.intervalBeats),
  )
    ? (settings.intervalBeats as SchedulerSettings["intervalBeats"])
    : defaultSchedulerSettings.intervalBeats;
  const crossfadeBeats = [1, 2, 4, 8].includes(Number(settings.crossfadeBeats))
    ? (settings.crossfadeBeats as SchedulerSettings["crossfadeBeats"])
    : defaultSchedulerSettings.crossfadeBeats;
  const minPlaybackRate = clampNumber(settings.minPlaybackRate ?? 1, 0.5, 1);
  const maxPlaybackRate = clampNumber(
    Math.max(settings.maxPlaybackRate ?? 1, minPlaybackRate),
    1,
    1.5,
  );

  return {
    enabled: Boolean(settings.enabled),
    shuffle: Boolean(settings.shuffle),
    intervalBeats,
    crossfadeBeats,
    minConfidence: clampNumber(settings.minConfidence ?? 0.58, 0, 1),
    minPlaybackRate,
    maxPlaybackRate,
    maxClipLoops: Math.round(clampNumber(settings.maxClipLoops ?? 1, 1, 12)),
    effectIntensity: clampNumber(settings.effectIntensity ?? 0.68, 0, 1),
    sensitivity: clampNumber(settings.sensitivity ?? 0.82, 0, 1),
    antiStrobe: Boolean(settings.antiStrobe),
  };
}

export function normalizePlaybackRates(
  playbackRates: Record<LayerKey, number>,
): Record<LayerKey, number> {
  return {
    A: clampNumber(playbackRates.A, 0.5, 1.5),
    B: clampNumber(playbackRates.B, 0.5, 1.5),
  };
}

export function nextSwitchBeat(
  beatIndex: number,
  intervalBeats: number,
): number {
  return Math.ceil((Math.floor(beatIndex) + 1) / intervalBeats) * intervalBeats;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}
