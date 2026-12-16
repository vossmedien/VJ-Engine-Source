export type ClipTiming = {
  durationSeconds: number;
  bpm?: number;
};

export type SegmentPlan = {
  targetBeats: number;
  targetSeconds: number;
  rawPlaybackRate: number;
  playbackRate: number;
  clamped: boolean;
};

export type TempoPlanSettings = {
  minPlaybackRate: number;
  maxPlaybackRate: number;
};

export function selectTempoAwareSegmentPlan(
  clip: ClipTiming,
  bpm: number,
  settings: TempoPlanSettings,
): SegmentPlan | null {
  const sourceBpm = normalizeTempoToReference(clip.bpm, bpm);

  if (!sourceBpm) {
    return null;
  }

  const intrinsicBeatCount = (clip.durationSeconds * sourceBpm) / 60;
  const targetBeats = clampInt(Math.round(intrinsicBeatCount), 4, 512);
  const targetSeconds = (60 / bpm) * targetBeats;
  const rawPlaybackRate = clip.durationSeconds / targetSeconds;
  const playbackRate = clamp(
    rawPlaybackRate,
    settings.minPlaybackRate,
    settings.maxPlaybackRate,
  );

  return {
    targetBeats,
    targetSeconds: round(targetSeconds, 3),
    rawPlaybackRate: round(rawPlaybackRate, 3),
    playbackRate: round(playbackRate, 3),
    clamped: playbackRate !== rawPlaybackRate,
  };
}

export function normalizeTempoToReference(
  sourceBpm: number | undefined,
  referenceBpm: number,
): number | null {
  if (
    typeof sourceBpm !== "number" ||
    !Number.isFinite(sourceBpm) ||
    sourceBpm <= 0
  ) {
    return null;
  }

  let normalized = sourceBpm;

  while (normalized < referenceBpm * 0.67) {
    normalized *= 2;
  }

  while (normalized > referenceBpm * 1.5) {
    normalized /= 2;
  }

  return normalized;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.round(clamp(value, min, max));
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, value));
}

function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}
