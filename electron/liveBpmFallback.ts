import type { BridgeBeatClockState } from "./beatClockBridge";

export function beatClockBpmForTrackContext(
  state: BridgeBeatClockState | null,
): number | null {
  if (
    !state ||
    state.status !== "running" ||
    state.mode === "simulator" ||
    state.confidence < 0.45
  ) {
    return null;
  }

  return normalizeLiveBpm(state.bpm);
}

function normalizeLiveBpm(value: number | null): number | null {
  if (!value || !Number.isFinite(value) || value < 40 || value > 220) {
    return null;
  }

  return Math.round(value * 10) / 10;
}
