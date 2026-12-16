import fs from "node:fs/promises";
import path from "node:path";

export const steadyStateCfrSkipRateLimit = 0.005;
export const transitionCfrSkipRateLimit = 0.01;
export const playbackStallLimitMs = 250;
export const rendererResponsivenessLimitMs = 100;
export const sourceCadenceToleranceRatio = 0.15;

export async function waitForNativeCadence({
  decoderPhase,
  layerKey,
  minimumElapsedSeconds = 8.5,
  runtimeRoot,
  timeoutMs,
}) {
  const statusPath = path.join(
    runtimeRoot,
    "logs",
    "native-output-status.json",
  );
  const deadline = Date.now() + timeoutMs;
  const minimumFps = 29;
  const samples = [];
  let lastSampleKey = "";

  while (Date.now() < deadline) {
    try {
      const status = JSON.parse(await fs.readFile(statusPath, "utf8"));
      const active = status.layers?.[layerKey];
      const sampleKey = nativeCadenceSampleKey(active, layerKey);
      if (
        status.engine === "avfoundation" &&
        status.running === true &&
        processExists(Number(status.pid)) &&
        active?.playing &&
        decoderPhaseMatches(active.decoderPhase, decoderPhase) &&
        Number(active.elapsedSeconds) >= 2.8 &&
        sampleKey !== lastSampleKey
      ) {
        lastSampleKey = sampleKey;
        const stalls = Number(active.stalls);
        samples.push({
          decodedFrameAvailabilityFps: Number(
            active.decodedFrameAvailabilityFps,
          ),
          decoderPhase: active.decoderPhase,
          decodedFramesAvailable: Number(active.decodedFramesAvailable),
          displayCallbackFps: Number(active.displayCallbackFps ?? active.fps),
          displayCallbacks: Number(active.displayCallbacks ?? active.frames),
          elapsedSeconds: Number(active.elapsedSeconds),
          fps: Number(active.fps),
          fpsSemantics: active.fpsSemantics,
          frameProbeEnabled: active.frameProbeEnabled === true,
          frames: Number(active.frames),
          measurement: active.measurement,
          mediaTimeAdvanceSeconds: Number(active.mediaTimeAdvanceSeconds),
          networkAccessLogDroppedFrames: Number(
            active.networkAccessLogDroppedFrames,
          ),
          networkAccessLogDroppedFramesMeasured:
            active.networkAccessLogDroppedFramesMeasured === true,
          phaseComplete: active.phaseComplete === true,
          playing: active.playing === true,
          proxySha256: active.proxySha256,
          sourceFrameRate: Number(active.sourceFrameRate),
          sourceFrameRateMode: active.sourceFrameRateMode,
          stalls,
          videoOutputPtsIntervalsMeasured: Number(
            active.videoOutputPtsIntervalsMeasured,
          ),
          videoOutputPtsGapSemantics: active.videoOutputPtsGapSemantics,
          videoOutputPtsGapMeasurementValid:
            active.videoOutputPtsGapMeasurementValid === true,
          videoOutputFramesAvailable: Number(active.videoOutputFramesAvailable),
          videoOutputCfrFramesSkipped: Number(
            active.videoOutputCfrFramesSkipped,
          ),
        });
        const result = summarizeNativeCadenceSamples(
          samples,
          minimumFps,
          minimumElapsedSeconds,
        );
        if (result) return result;
      }
    } catch {
      // Native helper has not emitted its first full cadence window yet.
    }
    await delay(100);
  }
  return null;
}

export function nativeCadenceSampleKey(cadence, layerKey) {
  if (!cadence || typeof cadence !== "object") return "";
  if (cadence.cadenceUpdatedAt) {
    return `${String(cadence.cadenceUpdatedAt)}:${String(layerKey)}`;
  }
  return JSON.stringify({ layer: String(layerKey), cadence });
}

function decoderPhaseMatches(actual, expected) {
  if (!expected) return true;
  const phases = Array.isArray(expected) ? expected : [expected];
  return phases.includes(actual);
}

export async function waitForNativeDecoderState({
  expected,
  runtimeRoot,
  timeoutMs,
}) {
  const statusPath = path.join(
    runtimeRoot,
    "logs",
    "native-output-status.json",
  );
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const status = JSON.parse(await fs.readFile(statusPath, "utf8"));
      if (
        status.engine === "avfoundation" &&
        status.running === true &&
        Number(status.decoderCount) === expected.count &&
        Number(status.maxDecoderCount) === expected.maximum &&
        (!expected.phase || status.decoderPhase === expected.phase)
      ) {
        return {
          count: Number(status.decoderCount),
          maximum: Number(status.maxDecoderCount),
          phase: String(status.decoderPhase),
        };
      }
    } catch {
      // Native helper has not published decoder state yet.
    }
    await delay(50);
  }
  throw new Error(
    `native decoder state did not reach ${JSON.stringify(expected)}`,
  );
}

export function assertProductionMicCadenceReport(report) {
  if (
    report.outputEngine !== "avfoundation" ||
    report.playlist.count < 5 ||
    report.playlist.uniqueAssetCount < 5 ||
    report.playlist.uniqueAssetCount !== report.playlist.count ||
    report.proxyContract?.passed !== true ||
    report.microphone.mode !== "live" ||
    report.microphone.status !== "running" ||
    cadenceProgressFailed(report.cadence) ||
    nativeCadenceFailed(
      report.outputEngine,
      report.cadence,
      steadyStateCfrSkipRateLimit,
    ) ||
    report.cadence.playbackRate !== 1 ||
    report.cadence.paused ||
    report.cadence.readyState < 2 ||
    rendererCadenceDropRateFailed(
      report.outputEngine,
      report.cadence,
      steadyStateCfrSkipRateLimit,
    ) ||
    report.cadence.filter !== "none" ||
    report.cadence.transform !== "none" ||
    nativeCadenceFailed(
      report.outputEngine,
      report.nativeTransitionCadence,
      transitionCfrSkipRateLimit,
    ) ||
    !report.output.changed ||
    report.runtimeWorkers.length > 0 ||
    report.memory.peakRssMb > 2048 ||
    report.performance.cpu.averageProcessTreePercent > 200 ||
    report.performance.cpu.longestConsecutiveSamplesOver350 > 2 ||
    report.performance.rendererLongTasks.maxDurationMs >
      rendererResponsivenessLimitMs ||
    !report.performance.rendererLongTasks.eventLoopDelay ||
    report.performance.rendererLongTasks.eventLoopDelay.sampleCount < 1 ||
    report.performance.rendererLongTasks.eventLoopDelay?.maxDelayMs >
      rendererResponsivenessLimitMs ||
    report.performance.commandAck?.local?.passed !== true ||
    report.performance.commandAck?.remote?.passed !== true ||
    report.performance.remoteTransport?.passed !== true ||
    nativeDecoderLifecycleFailed(report) ||
    !report.processCleanup.appTreeGone ||
    report.processCleanup.remainingPids.length > 0 ||
    report.stopped.mode !== "idle"
  ) {
    throw new Error(
      `production microphone cadence smoke failed: ${JSON.stringify(report)}`,
    );
  }
}

export function summarizeNativeCadenceSamples(
  samples,
  minimumFps = 29,
  minimumElapsedSeconds = 8.5,
) {
  const elapsedSeconds = samples.reduce(
    (total, sample) => total + sample.elapsedSeconds,
    0,
  );
  if (elapsedSeconds < minimumElapsedSeconds) return null;
  const displayCallbacks = samples.reduce(
    (total, sample) => total + sample.displayCallbacks,
    0,
  );
  const decodedFramesAvailable = samples.reduce(
    (total, sample) => total + Math.max(0, sample.decodedFramesAvailable),
    0,
  );
  const ignorableCompletionTails = new Set(
    samples.filter(isIgnorablePhaseCompletionTail),
  );
  const measuredSamples = samples.filter(
    (sample) => !ignorableCompletionTails.has(sample),
  );
  const videoOutputPtsGapMeasurementValid = samples.every(
    (sample) =>
      ignorableCompletionTails.has(sample) ||
      (sample.videoOutputPtsGapMeasurementValid === true &&
        sample.videoOutputPtsIntervalsMeasured > 0 &&
        sample.videoOutputFramesAvailable > 0 &&
        sample.videoOutputCfrFramesSkipped >= 0),
  );
  const videoOutputPtsIntervalsMeasured = videoOutputPtsGapMeasurementValid
    ? samples.reduce(
        (total, sample) => total + sample.videoOutputPtsIntervalsMeasured,
        0,
      )
    : null;
  const videoOutputFramesAvailable = videoOutputPtsGapMeasurementValid
    ? samples.reduce(
        (total, sample) => total + sample.videoOutputFramesAvailable,
        0,
      )
    : null;
  const videoOutputCfrFramesSkipped = videoOutputPtsGapMeasurementValid
    ? samples.reduce(
        (total, sample) => total + sample.videoOutputCfrFramesSkipped,
        0,
      )
    : null;
  const decodedFrameAvailabilityFps = round(
    decodedFramesAvailable / elapsedSeconds,
  );
  const sourceFrameRate = consistentSourceFrameRate(samples);
  const decoderPhase = consistentString(
    samples.map((sample) => sample.decoderPhase),
  );
  const measurement = consistentString(
    samples.map((sample) => sample.measurement),
  );
  const proxySha256 = consistentString(
    samples.map((sample) => sample.proxySha256),
  );
  const sourceFrameRateMode = consistentString(
    samples.map((sample) => sample.sourceFrameRateMode),
  );
  const videoOutputPtsGapSemantics = consistentString(
    samples.map((sample) => sample.videoOutputPtsGapSemantics),
  );
  return {
    budgetMissedFrames: samples.reduce(
      (total, sample) =>
        total +
        Math.max(
          0,
          Math.ceil(minimumFps * sample.elapsedSeconds) - sample.frames,
        ),
      0,
    ),
    callbacks: displayCallbacks,
    decodedFrameAvailabilityFps,
    decoderPhase,
    decodedFrames: decodedFramesAvailable,
    decodedFramesAvailable,
    displayCallbackFps: round(displayCallbacks / elapsedSeconds),
    displayCallbacks,
    elapsedSeconds: round(elapsedSeconds),
    engine: "avfoundation",
    filter: "none",
    measurement,
    fpsSemantics: "display-callback-cadence",
    frameProbeEnabled: samples.every((sample) => sample.frameProbeEnabled),
    mediaTimeAdvanceSeconds: round(
      samples.reduce(
        (total, sample) => total + Number(sample.mediaTimeAdvanceSeconds || 0),
        0,
      ),
    ),
    maximumPlaybackDeficitMs: round(
      Math.max(
        ...samples.map((sample) =>
          Math.max(
            0,
            (Number(sample.elapsedSeconds) -
              Number(sample.mediaTimeAdvanceSeconds || 0)) *
              1_000,
          ),
        ),
      ),
    ),
    minimumFps,
    minPlaybackProgressRatio: round(
      Math.min(
        ...measuredSamples.map((sample) =>
          Number(sample.elapsedSeconds) > 0
            ? Number(sample.mediaTimeAdvanceSeconds || 0) /
              Number(sample.elapsedSeconds)
            : 0,
        ),
      ),
    ),
    paused: false,
    phaseComplete: samples.some((sample) => sample.phaseComplete === true),
    playbackRate: 1,
    presentedFps: null,
    proxySha256,
    readyState: 4,
    samples,
    sourceCadenceRatio:
      sourceFrameRate === null
        ? null
        : round(decodedFrameAvailabilityFps / sourceFrameRate),
    sourceFrameRate,
    sourceFrameRateMode,
    stalls: samples.reduce(
      (total, sample) => total + Math.max(0, Number(sample.stalls) || 0),
      0,
    ),
    transform: "none",
    videoOutputPtsIntervalsMeasured,
    videoOutputPtsGapSemantics,
    videoOutputPtsGapMeasurementValid,
    videoOutputFramesAvailable,
    videoOutputCfrFramesSkipped,
    videoOutputCfrSkipRatio: videoOutputPtsGapMeasurementValid
      ? round(
          videoOutputCfrFramesSkipped /
            Math.max(
              1,
              videoOutputFramesAvailable + videoOutputCfrFramesSkipped,
            ),
        )
      : null,
  };
}

function nativeCadenceFailed(outputEngine, cadence, cfrSkipRatioLimit) {
  if (outputEngine !== "avfoundation") return false;
  const expectedMeasurement = cadence?.frameProbeEnabled
    ? "display-link-with-test-video-output-pts-probe"
    : "display-link-callback-cadence";
  return Boolean(
    !cadence ||
    cadence.stalls !== 0 ||
    cadence.measurement !== expectedMeasurement ||
    cadence.sourceFrameRateMode !== "cfr" ||
    !/^[a-f0-9]{64}$/.test(String(cadence.proxySha256 ?? "")) ||
    (cadence.frameProbeEnabled && cadence.decodedFramesAvailable < 1) ||
    cadence.videoOutputPtsGapSemantics !==
      "cfr-source-pts-acquisition-gaps-at-display-link" ||
    cadence.videoOutputPtsGapMeasurementValid !== true ||
    cadence.videoOutputFramesAvailable < 1 ||
    !sourceCadenceMatches(cadence) ||
    videoOutputCfrSkipRateFailed(cadence, cfrSkipRatioLimit) ||
    cadencePlaybackDeficitMs(cadence) > playbackStallLimitMs ||
    cadence.minPlaybackProgressRatio < 0.85 ||
    cadence.mediaTimeAdvanceSeconds < cadence.elapsedSeconds * 0.85,
  );
}

export function sourceCadenceMatches(cadence) {
  const sourceFrameRate = Number(cadence?.sourceFrameRate);
  const decodedFrameAvailabilityFps = Number(
    cadence?.decodedFrameAvailabilityFps,
  );
  if (
    cadence?.frameProbeEnabled !== true ||
    !Number.isFinite(sourceFrameRate) ||
    sourceFrameRate <= 0 ||
    !Number.isFinite(decodedFrameAvailabilityFps) ||
    decodedFrameAvailabilityFps <= 0
  ) {
    return false;
  }
  const ratio = decodedFrameAvailabilityFps / sourceFrameRate;
  return (
    ratio >= 1 - sourceCadenceToleranceRatio &&
    ratio <= 1 + sourceCadenceToleranceRatio
  );
}

function consistentSourceFrameRate(samples) {
  const values = samples.map((sample) => Number(sample.sourceFrameRate));
  if (
    values.length !== samples.length ||
    values.some((value) => !Number.isFinite(value) || value <= 0)
  ) {
    return null;
  }
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  if (maximum - minimum > maximum * 0.001) return null;
  return round(
    values.reduce((total, value) => total + value, 0) / values.length,
  );
}

function consistentString(values) {
  if (!values.length || values.some((value) => typeof value !== "string")) {
    return "mixed-or-missing";
  }
  return values.every((value) => value === values[0])
    ? values[0]
    : "mixed-or-missing";
}

function isIgnorablePhaseCompletionTail(sample) {
  const elapsedSeconds = Number(sample?.elapsedSeconds);
  return Boolean(
    sample?.decoderPhase === "transition" &&
    sample?.phaseComplete === true &&
    Number.isFinite(elapsedSeconds) &&
    elapsedSeconds > 0 &&
    elapsedSeconds < 0.05 &&
    sample?.frameProbeEnabled === true &&
    Number(sample?.videoOutputPtsIntervalsMeasured) === 0 &&
    Number(sample?.videoOutputFramesAvailable) >= 0 &&
    Number(sample?.videoOutputCfrFramesSkipped) === 0,
  );
}

function cadenceProgressFailed(cadence) {
  return Boolean(
    !cadence ||
    cadence.mediaTimeAdvanceSeconds < cadence.elapsedSeconds * 0.85 ||
    cadencePlaybackDeficitMs(cadence) > playbackStallLimitMs,
  );
}

function rendererCadenceDropRateFailed(outputEngine, cadence, limit) {
  if (outputEngine === "avfoundation") return false;
  return Boolean(
    !cadence ||
    !Number.isFinite(cadence?.droppedRatio) ||
    Number(cadence.droppedRatio) > limit,
  );
}

function videoOutputCfrSkipRateFailed(cadence, limit) {
  return Boolean(
    !cadence ||
    !Number.isFinite(cadence?.videoOutputCfrSkipRatio) ||
    Number(cadence.videoOutputCfrSkipRatio) > limit,
  );
}

function cadencePlaybackDeficitMs(cadence) {
  const explicit = Number(
    cadence?.maximumPlaybackDeficitMs ?? cadence?.playbackDeficitMs,
  );
  if (Number.isFinite(explicit)) return Math.max(0, explicit);
  const elapsed = Number(cadence?.elapsedSeconds);
  const progressed = Number(cadence?.mediaTimeAdvanceSeconds);
  if (!Number.isFinite(elapsed) || !Number.isFinite(progressed)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(0, (elapsed - progressed) * 1_000);
}

function nativeDecoderLifecycleFailed(report) {
  if (report.outputEngine !== "avfoundation") return false;
  return Boolean(
    report.performance.decoders.steady?.count !== 1 ||
    report.performance.decoders.transition?.count !== 2 ||
    report.performance.decoders.settled?.count !== 1,
  );
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function round(value) {
  return Number.isFinite(Number(value))
    ? Math.round(Number(value) * 1000) / 1000
    : 0;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
