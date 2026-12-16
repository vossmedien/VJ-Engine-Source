import type { VisualSyncState } from "./scheduler";

export type SchedulerCountdown = {
  beatsRemaining: number;
  secondsRemaining: number;
  progress: number;
};

export type StableSchedulerCountdown = SchedulerCountdown & {
  atMs: number;
  currentBeat: number;
  windowKey: string;
};

export type SchedulerCountdownState = "running" | "manual-paused" | "waiting";

type CountdownVisualState = Pick<
  VisualSyncState,
  | "frame"
  | "lastSwitchBeat"
  | "nextSwitchBeat"
  | "settings"
  | "status"
  | "switchCount"
>;

export function schedulerCountdownState(
  visual: CountdownVisualState,
): SchedulerCountdownState {
  const bpm = visual.frame.bpm;

  if (!visual.settings.enabled) {
    return "manual-paused";
  }

  if (
    visual.status !== "locked" ||
    visual.nextSwitchBeat === null ||
    !bpm ||
    bpm <= 0
  ) {
    return "waiting";
  }

  return "running";
}

export function computeSchedulerCountdown(
  visual: CountdownVisualState,
): SchedulerCountdown | null {
  const bpm = visual.frame.bpm;
  const nextSwitchBeat = visual.nextSwitchBeat;

  if (
    schedulerCountdownState(visual) !== "running" ||
    nextSwitchBeat === null ||
    !bpm ||
    bpm <= 0
  ) {
    return null;
  }

  const currentBeat = Math.max(0, Math.floor(visual.frame.beatIndex));
  const intervalBeats = countdownIntervalBeats(visual, nextSwitchBeat);
  const beatsRemaining = Math.min(
    intervalBeats,
    Math.max(0, nextSwitchBeat - currentBeat),
  );
  const elapsedBeats = Math.min(
    intervalBeats,
    Math.max(0, intervalBeats - beatsRemaining),
  );

  return {
    beatsRemaining,
    secondsRemaining: Math.max(0, Math.round((beatsRemaining * 60) / bpm)),
    progress: elapsedBeats / intervalBeats,
  };
}

export function computeStableSchedulerCountdown(
  visual: CountdownVisualState,
  previous: StableSchedulerCountdown | null,
  windowScope: string | null = null,
): StableSchedulerCountdown | null {
  const countdown = computeSchedulerCountdown(visual);

  if (!countdown) {
    return null;
  }

  const atMs = visual.frame.atMs;
  const currentBeat = Math.max(0, Math.floor(visual.frame.beatIndex));
  const windowKey = schedulerCountdownWindowKey(visual, windowScope);
  const next: StableSchedulerCountdown = {
    ...countdown,
    atMs,
    currentBeat,
    windowKey,
  };

  if (!previous || previous.windowKey !== windowKey) {
    return next;
  }

  if (
    countdown.beatsRemaining > previous.beatsRemaining ||
    countdown.secondsRemaining > previous.secondsRemaining
  ) {
    const elapsedSeconds = Math.max(
      0,
      Math.floor((atMs - previous.atMs) / 1000),
    );
    const cappedSeconds = Math.max(
      0,
      previous.secondsRemaining - elapsedSeconds,
    );
    const cappedBeats = Math.min(
      countdown.beatsRemaining,
      previous.beatsRemaining,
    );
    const intervalBeats =
      visual.lastSwitchBeat === null || visual.nextSwitchBeat === null
        ? Math.max(1, visual.settings.intervalBeats)
        : countdownIntervalBeats(visual, visual.nextSwitchBeat);

    return {
      ...next,
      beatsRemaining: cappedBeats,
      secondsRemaining: Math.min(countdown.secondsRemaining, cappedSeconds),
      progress: Math.max(next.progress, 1 - cappedBeats / intervalBeats),
    };
  }

  return next;
}

export function formatCountdownTime(seconds: number): string {
  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function schedulerCountdownWindowKey(
  visual: CountdownVisualState,
  windowScope: string | null,
): string {
  const windowIdentity =
    windowScope && windowScope.trim().length > 0
      ? windowScope.trim()
      : `beat:${visual.lastSwitchBeat ?? "none"}`;

  return [
    visual.status,
    visual.settings.enabled ? "enabled" : "paused",
    visual.settings.intervalBeats,
    visual.switchCount,
    windowIdentity,
  ].join(":");
}

function countdownIntervalBeats(
  visual: CountdownVisualState,
  nextSwitchBeat: number,
): number {
  const configuredInterval = Math.max(1, visual.settings.intervalBeats);

  if (visual.lastSwitchBeat === null) {
    return configuredInterval;
  }

  const rawInterval = Math.max(1, nextSwitchBeat - visual.lastSwitchBeat);

  return Math.min(configuredInterval, rawInterval);
}
