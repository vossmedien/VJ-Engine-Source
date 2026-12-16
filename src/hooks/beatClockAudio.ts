import {
  SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
  normalizeBeatClockSignalState,
  type BeatClockState,
  type BeatEstimator,
  type FrequencyBands,
} from "../lib/beatClock";

export type AudioInputDevice = {
  deviceId: string;
  label: string;
};

export type AudioRuntime = {
  stream?: MediaStream;
  context?: AudioContext;
  analyser?: AnalyserNode;
  worklet?: AudioWorkletNode;
  silence?: GainNode;
  rafId?: number;
  silentTimerId?: number;
  stopNative?: () => void;
};

export type NativeSystemAudioStartState = "unavailable" | "handled";

export const STORAGE_KEY = "vj-engine.beat-clock";
export const SYSTEM_AUDIO_PERMISSION_TIMEOUT_MS = 8000;
export type PersistedBeatClock = {
  visualOffsetMs?: number;
  locked?: boolean;
  lockBpm?: number | null;
};

export function readFrequencyBands(analyser: AnalyserNode): FrequencyBands {
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);

  const sampleRate = analyser.context.sampleRate;
  const binHz = sampleRate / analyser.fftSize;

  return {
    low: averageBand(data, binHz, 20, 180),
    mid: averageBand(data, binHz, 180, 2500),
    high: averageBand(data, binHz, 2500, 10000),
  };
}

export function averageBand(
  data: Uint8Array,
  binHz: number,
  startHz: number,
  endHz: number,
): number {
  const start = Math.max(0, Math.floor(startHz / binHz));
  const end = Math.min(data.length - 1, Math.ceil(endHz / binHz));
  let sum = 0;
  let count = 0;

  for (let index = start; index <= end; index += 1) {
    sum += data[index] / 255;
    count += 1;
  }

  return count ? Number((sum / count).toFixed(3)) : 0;
}

export function stopRuntime(runtime: AudioRuntime | null) {
  if (!runtime) {
    return;
  }

  runtime.stopNative?.();

  if (runtime.rafId) {
    window.cancelAnimationFrame(runtime.rafId);
  }

  if (runtime.silentTimerId) {
    window.clearTimeout(runtime.silentTimerId);
  }

  runtime.worklet?.disconnect();
  runtime.worklet?.port.close();
  runtime.silence?.disconnect();
  runtime.analyser?.disconnect();

  if (runtime.stream) {
    stopMediaStream(runtime.stream);
  }

  if (runtime.context) {
    void runtime.context.close().catch(() => undefined);
  }
}

export function stopMediaStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

export function stopSimulator(timerId: number | null) {
  if (timerId !== null) {
    window.clearInterval(timerId);
  }
}

export function permissionDeniedMessage(mode: "live" | "system"): string {
  return mode === "system"
    ? "System audio permission denied."
    : "Audio input permission denied.";
}

export function normalizeNativeSystemAudioError(
  message: string | undefined,
): string {
  if (!message) {
    return "Native system audio helper failed.";
  }

  if (
    message.includes("stalled during CoreAudio setup") ||
    message.includes("did not become ready")
  ) {
    return "Native system audio helper stalled during CoreAudio setup.";
  }

  if (message.includes("exited")) {
    return "Native system audio helper exited.";
  }

  return message;
}

export function isRecoverableNativeSystemAudioStartError(
  message: string | undefined,
): boolean {
  if (!message) {
    return false;
  }

  return (
    message.includes("stalled during CoreAudio setup") ||
    message.includes("did not become ready")
  );
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function updateAudioFrame(
  current: BeatClockState,
  estimator: BeatEstimator,
  atMs: number,
  energy: number,
  bands: FrequencyBands,
): BeatClockState {
  const nextState = estimator.update(
    {
      ...current,
      status: current.mode === "idle" ? "running" : current.status,
    },
    {
      atMs,
      energy,
      bands,
    },
  );
  const normalizedState = normalizeBeatClockSignalState(nextState, atMs);

  if (
    nextState.mode === "system" &&
    nextState.message !== SYSTEM_AUDIO_NO_SIGNAL_MESSAGE &&
    normalizedState.message === SYSTEM_AUDIO_NO_SIGNAL_MESSAGE
  ) {
    estimator.reset();
  }

  if (
    normalizedState.mode === "system" &&
    nextState.message === SYSTEM_AUDIO_NO_SIGNAL_MESSAGE &&
    normalizedState.message !== SYSTEM_AUDIO_NO_SIGNAL_MESSAGE
  ) {
    return {
      ...normalizedState,
    };
  }

  return normalizedState;
}

export function sameAudioInputDevices(
  current: AudioInputDevice[],
  next: AudioInputDevice[],
): boolean {
  return (
    current.length === next.length &&
    current.every(
      (device, index) =>
        device.deviceId === next[index]?.deviceId &&
        device.label === next[index]?.label,
    )
  );
}

export function readPersistedBeatClock(): PersistedBeatClock {
  try {
    const rawValue = window.localStorage.getItem(STORAGE_KEY);

    if (!rawValue) {
      return {};
    }

    return JSON.parse(rawValue) as PersistedBeatClock;
  } catch {
    return {};
  }
}

export function persistBeatClock(state: PersistedBeatClock) {
  try {
    const payload: PersistedBeatClock = {
      visualOffsetMs: state.visualOffsetMs,
      locked: state.locked,
      lockBpm: state.lockBpm,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Local persistence is non-critical.
  }
}

export function runSimulatorLoop({
  nextBeatAtRef,
  push,
  startAtRef,
}: {
  nextBeatAtRef: { current: number };
  push: (atMs: number, energy: number, bands: FrequencyBands) => void;
  startAtRef: { current: number };
}): number {
  return window.setInterval(() => {
    const now = performance.now();
    const elapsed = now - startAtRef.current;
    const interval = 60000 / 124;
    let analysisAtMs = now;
    let pulse = 0.01;

    if (now >= nextBeatAtRef.current) {
      analysisAtMs = nextBeatAtRef.current;
      pulse = 0.92;
      nextBeatAtRef.current += interval;

      while (nextBeatAtRef.current < now) {
        nextBeatAtRef.current += interval;
      }
    }

    const distanceToBeat = Math.min(
      elapsed % interval,
      interval - (elapsed % interval),
    );
    const bandPulse = pulse > 0.5;

    push(analysisAtMs, pulse, {
      low: bandPulse ? 0.9 : 0.2,
      mid: bandPulse ? 0.56 : 0.16,
      high: bandPulse || distanceToBeat < 70 ? 0.32 : 0.08,
    });
  }, 33);
}
