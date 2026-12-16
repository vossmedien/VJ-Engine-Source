export type BridgeBeatClockState = {
  mode: "idle" | "live" | "system" | "simulator";
  status:
    | "idle"
    | "starting"
    | "running"
    | "permission-denied"
    | "unsupported"
    | "error";
  bpm: number | null;
  confidence: number;
  phase: number;
  energy: number;
  bands: {
    low: number;
    mid: number;
    high: number;
  };
  onset: boolean;
  message: string;
  visualOffsetMs: number;
};

export function sanitizeBeatClockState(
  candidate: unknown,
): BridgeBeatClockState | null {
  if (!candidate || typeof candidate !== "object") {
    return null;
  }

  const value = candidate as Partial<BridgeBeatClockState>;

  if (!isBeatClockMode(value.mode) || !isBeatClockStatus(value.status)) {
    return null;
  }

  return {
    mode: value.mode,
    status: value.status,
    bpm: sanitizeNullableNumber(value.bpm),
    confidence: clamp01(value.confidence),
    phase: clamp01(value.phase),
    energy: clamp01(value.energy),
    bands: {
      low: clamp01(value.bands?.low),
      mid: clamp01(value.bands?.mid),
      high: clamp01(value.bands?.high),
    },
    onset: value.onset === true,
    message:
      typeof value.message === "string" ? value.message.slice(0, 160) : "",
    visualOffsetMs: Math.round(clampNumber(value.visualOffsetMs, -500, 500)),
  };
}

function isBeatClockMode(
  value: unknown,
): value is BridgeBeatClockState["mode"] {
  return (
    value === "idle" ||
    value === "live" ||
    value === "system" ||
    value === "simulator"
  );
}

function isBeatClockStatus(
  value: unknown,
): value is BridgeBeatClockState["status"] {
  return (
    value === "idle" ||
    value === "starting" ||
    value === "running" ||
    value === "permission-denied" ||
    value === "unsupported" ||
    value === "error"
  );
}

function sanitizeNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp01(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 0;
}

function clampNumber(value: unknown, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : min;
}
