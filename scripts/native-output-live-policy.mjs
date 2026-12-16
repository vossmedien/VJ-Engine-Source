import {
  playbackStallLimitMs,
  sourceCadenceMatches,
  summarizeNativeCadenceSamples,
} from "./production-cadence-policy.mjs";

export const minimumNativeTransitionCoverageSeconds = 7.5;
export const steadyMinimumSamples = 3;

export function summarizeNativeOutputCadence(
  samples,
  {
    expectedSourceFrameRate,
    minimumElapsedSeconds = 8.5,
    minimumSamples = 1,
  } = {},
) {
  // Callers waiting for a window must not settle on fewer samples than the
  // gate evaluates; a long first sample can cover the duration on its own.
  if (samples.length < minimumSamples) return null;
  const sourceFrameRate = Number(expectedSourceFrameRate);
  const transitionSamples = samples.filter(
    (sample) => sample?.decoderPhase === "transition",
  );
  const isTransitionCadence =
    samples.length > 0 && transitionSamples.length === samples.length;
  if (
    isTransitionCadence &&
    !transitionSamples.some((sample) => sample?.phaseComplete === true)
  ) {
    return null;
  }
  const minimumFps =
    Number.isFinite(sourceFrameRate) && sourceFrameRate > 0
      ? Math.min(29, sourceFrameRate * 0.9)
      : 29;
  return summarizeNativeCadenceSamples(
    samples,
    minimumFps,
    isTransitionCadence
      ? Math.max(minimumElapsedSeconds, minimumNativeTransitionCoverageSeconds)
      : minimumElapsedSeconds,
  );
}

export function selectNativeCadenceEvents(
  events,
  { decoderPhase, endIndex = events.length, layer, startIndex = 0 } = {},
) {
  const decoderPhases = Array.isArray(decoderPhase)
    ? decoderPhase
    : decoderPhase
      ? [decoderPhase]
      : [];
  return events
    .slice(startIndex, endIndex)
    .filter(
      (event) =>
        event?.event === "cadence" &&
        event.layer === layer &&
        (decoderPhases.length === 0 ||
          decoderPhases.includes(event.decoderPhase)) &&
        event.playing === true &&
        (Number(event.elapsedSeconds) >= 2.8 ||
          (event.phaseComplete === true && Number(event.elapsedSeconds) > 0)),
    );
}

export function evaluateNativeOutputCadence(
  cadence,
  { cfrSkipRateLimit, expectedSourceFrameRate, minimumSamples = 1 } = {},
) {
  const failures = [];
  const expectedFps = Number(expectedSourceFrameRate);
  const actualFps = Number(cadence?.sourceFrameRate);
  const videoOutputCfrSkipRatio = Number(cadence?.videoOutputCfrSkipRatio);
  const playbackDeficitMs = Number(cadence?.maximumPlaybackDeficitMs);
  const samples = Array.isArray(cadence?.samples) ? cadence.samples : [];
  const isTransitionCadence = samples.some(
    (sample) => sample?.decoderPhase === "transition",
  );

  if (!cadence) failures.push("missing-cadence");
  if (samples.length < minimumSamples) failures.push("insufficient-samples");
  if (
    cadence?.measurement !== "display-link-with-test-video-output-pts-probe"
  ) {
    failures.push("unexpected-measurement");
  }
  if (cadence?.frameProbeEnabled !== true)
    failures.push("frame-probe-disabled");
  if (cadence?.sourceFrameRateMode !== "cfr") {
    failures.push("unverified-proxy-frame-rate-mode");
  }
  if (!/^[a-f0-9]{64}$/.test(String(cadence?.proxySha256 ?? ""))) {
    failures.push("unverified-proxy-sha256");
  }
  if (Number(cadence?.decodedFramesAvailable) < 1) {
    failures.push("missing-decoded-frames");
  }
  if (
    cadence?.videoOutputPtsGapSemantics !==
    "cfr-source-pts-acquisition-gaps-at-display-link"
  ) {
    failures.push("unexpected-video-output-gap-semantics");
  }
  if (cadence?.videoOutputPtsGapMeasurementValid !== true) {
    failures.push("unmeasured-video-output-frame-gaps");
  }
  if (Number(cadence?.videoOutputFramesAvailable) < 1) {
    failures.push("missing-video-output-frames");
  }
  if (
    !Number.isFinite(videoOutputCfrSkipRatio) ||
    videoOutputCfrSkipRatio > Number(cfrSkipRateLimit)
  ) {
    failures.push("video-output-cfr-skip-rate-budget");
  }
  if (!sourceCadenceMatches(cadence)) failures.push("source-cadence-mismatch");
  if (
    !Number.isFinite(expectedFps) ||
    expectedFps <= 0 ||
    !Number.isFinite(actualFps) ||
    Math.abs(actualFps - expectedFps) > expectedFps * 0.001
  ) {
    failures.push("unexpected-source-frame-rate");
  }
  if (Number(cadence?.minPlaybackProgressRatio) < 0.85) {
    failures.push("playback-progress-ratio");
  }
  if (
    !Number.isFinite(playbackDeficitMs) ||
    playbackDeficitMs > playbackStallLimitMs
  ) {
    failures.push("playback-deficit-budget");
  }
  if (Number(cadence?.stalls) !== 0) failures.push("playback-stall");
  if (samples.some((sample) => sample?.playing !== true)) {
    failures.push("non-playing-sample");
  }
  if (isTransitionCadence) {
    if (samples.some((sample) => sample?.decoderPhase !== "transition")) {
      failures.push("mixed-decoder-phases");
    }
    if (cadence?.phaseComplete !== true) {
      failures.push("missing-transition-phase-complete");
    }
    if (
      Number(cadence?.elapsedSeconds) < minimumNativeTransitionCoverageSeconds
    ) {
      failures.push("incomplete-transition-coverage");
    }
  }

  return { failures, passed: failures.length === 0 };
}
