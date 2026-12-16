import { clamp01, clampNumber } from "./remoteCommandUtils";

export function schedulerSwitchCommandFromRemote(
  state: unknown,
  command: Record<string, unknown>,
): { type: string; [key: string]: unknown } {
  const stateRecord = recordValue(state);
  const visual = recordValue(stateRecord.visual);
  const frame = recordValue(visual.frame);
  const settings = recordValue(visual.settings);
  const beatIndex = Math.round(
    clampNumber(command.beatIndex ?? frame.beatIndex ?? 1, 0, 1_000_000),
  );
  const intervalBeats = Math.round(
    clampNumber(settings.intervalBeats ?? 16, 4, 512),
  );

  return {
    type: "scheduler-switch",
    beatIndex,
    crossfadeMs: Math.round(
      clampNumber(command.crossfadeMs ?? visual.crossfadeMs ?? 640, 360, 8000),
    ),
    frame: {
      atMs: clampNumber(
        command.atMs ?? frame.atMs ?? Date.now(),
        0,
        Date.now(),
      ),
      mode: frame.mode === "fallback" ? "fallback" : "locked",
      bpm: clampNumber(command.bpm ?? frame.bpm ?? 124, 60, 220),
      beatIndex,
      phase: clamp01(Number(command.phase ?? frame.phase ?? 0)),
      confidence: clamp01(
        Number(command.confidence ?? frame.confidence ?? 0.95),
      ),
      uniforms: schedulerSwitchUniforms(frame.uniforms),
    },
    nextSwitchBeat: Math.round(
      clampNumber(
        command.nextSwitchBeat ?? beatIndex + intervalBeats,
        1,
        1_000_512,
      ),
    ),
    playbackRates: schedulerSwitchPlaybackRates(visual.layerPlaybackRates),
    reason: String(command.reason ?? "remote scheduler switch"),
  };
}

function schedulerSwitchPlaybackRates(value: unknown): Record<string, number> {
  const rates = recordValue(value);

  return {
    A: clampNumber(rates.A ?? 1, 0.5, 2),
    B: clampNumber(rates.B ?? 1, 0.5, 2),
  };
}

function schedulerSwitchUniforms(value: unknown): Record<string, number> {
  const uniforms = recordValue(value);

  return {
    low: clamp01(Number(uniforms.low ?? 0.6)),
    mid: clamp01(Number(uniforms.mid ?? 0.4)),
    high: clamp01(Number(uniforms.high ?? 0.2)),
    energy: clamp01(Number(uniforms.energy ?? 0.55)),
    pulse: clamp01(Number(uniforms.pulse ?? 0.7)),
    flash: clamp01(Number(uniforms.flash ?? 0.08)),
    bloom: clampNumber(uniforms.bloom ?? 0.3, 0, 2),
    contrast: clampNumber(uniforms.contrast ?? 1.05, 0.2, 2.5),
    saturation: clampNumber(uniforms.saturation ?? 1.1, 0, 2.5),
    hueRotateDeg: clampNumber(uniforms.hueRotateDeg ?? 12, -360, 360),
  };
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
