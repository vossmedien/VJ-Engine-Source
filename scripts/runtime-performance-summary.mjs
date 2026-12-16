export function summarizeRuntimePerformance(samples, rendererLongTasks) {
  const cpuValues = samples.map((sample) => sample.cpuPercent);
  const decoderValues = samples
    .flatMap((sample) => [sample.decoderCount, sample.maxDecoderCount])
    .filter((value) => Number.isFinite(value));
  const cadenceValues = uniqueCadenceSamples(samples).filter(
    (sample) => sample.playing && sample.elapsedSeconds >= 2.5,
  );
  const steadyCadenceValues = cadenceValues.filter(
    (sample) => sample.decoderPhase !== "transition",
  );
  const transitionCadenceValues = cadenceValues.filter(
    (sample) => sample.decoderPhase === "transition",
  );
  const worstProgressSample = cadenceValues.reduce(
    (worst, sample) =>
      !worst || sample.playbackProgressRatio < worst.playbackProgressRatio
        ? sample
        : worst,
    null,
  );

  return {
    cpu: summarizeCpuPerformance(cpuValues),
    decoders: {
      maximum: decoderValues.length ? Math.max(...decoderValues) : null,
    },
    nativeCadence: {
      minimumDecodedFrameAvailabilityFps: minimumNullable(
        cadenceValues
          .map((sample) => sample.decodedFrameAvailabilityFps)
          .filter((value) => value >= 0),
      ),
      minimumDisplayCallbackFps: cadenceValues.length
        ? Math.min(...cadenceValues.map((sample) => sample.displayCallbackFps))
        : null,
      minimumSourceCadenceRatio: minimumNullable(
        cadenceValues
          .map((sample) => sample.sourceCadenceRatio)
          .filter(Number.isFinite),
      ),
      maximumSourceCadenceRatio: maximumNullable(
        cadenceValues
          .map((sample) => sample.sourceCadenceRatio)
          .filter(Number.isFinite),
      ),
      minimumSourceFrameRate: minimumNullable(
        cadenceValues
          .map((sample) => sample.sourceFrameRate)
          .filter((value) => value > 0),
      ),
      maxStalls: cadenceValues.length
        ? Math.max(...cadenceValues.map((sample) => sample.stalls))
        : null,
      maximumPlaybackDeficitMs: maximumNullable(
        cadenceValues.map((sample) => sample.playbackDeficitMs),
      ),
      maximumSteadyVideoOutputWindowCfrSkipRatio: maximumNullable(
        steadyCadenceValues
          .map((sample) => sample.videoOutputCfrSkipRatio)
          .filter(Number.isFinite),
      ),
      maximumTransitionVideoOutputWindowCfrSkipRatio: maximumNullable(
        transitionCadenceValues
          .map((sample) => sample.videoOutputCfrSkipRatio)
          .filter(Number.isFinite),
      ),
      minimumFps: cadenceValues.length
        ? Math.min(...cadenceValues.map((sample) => sample.fps))
        : null,
      minimumPlaybackProgressRatio: cadenceValues.length
        ? Math.min(
            ...cadenceValues.map((sample) => sample.playbackProgressRatio),
          )
        : null,
      sampleCount: cadenceValues.length,
      steadySampleCount: steadyCadenceValues.length,
      steadyVideoOutputCfrSkipRatio:
        aggregateVideoOutputCfrSkipRatio(steadyCadenceValues),
      transitionSampleCount: transitionCadenceValues.length,
      transitionVideoOutputCfrSkipRatio: aggregateVideoOutputCfrSkipRatio(
        transitionCadenceValues,
      ),
      invalidVideoOutputPtsGapSampleCount: cadenceValues.filter(
        (sample) =>
          sample.videoOutputPtsGapMeasurementValid !== true ||
          !Number.isFinite(sample.videoOutputCfrSkipRatio),
      ).length,
      invalidProxyCfrContractSampleCount: cadenceValues.filter(
        (sample) =>
          sample.sourceFrameRateMode !== "cfr" ||
          !/^[a-f0-9]{64}$/.test(sample.proxySha256),
      ).length,
      unmeasuredSourceCadenceSampleCount: cadenceValues.filter(
        (sample) => !Number.isFinite(sample.sourceCadenceRatio),
      ).length,
      unknownSourceFrameRateSampleCount: cadenceValues.filter(
        (sample) => sample.sourceFrameRate <= 0,
      ).length,
      worstProgressSample,
      unexpectedMeasurements: [
        ...new Set(
          cadenceValues
            .map((sample) => sample.measurement)
            .filter(
              (measurement) =>
                measurement !== "display-link-callback-cadence" &&
                measurement !== "display-link-with-test-video-output-pts-probe",
            ),
        ),
      ],
      unexpectedVideoOutputPtsGapSemantics: [
        ...new Set(
          cadenceValues
            .filter((sample) => sample.frameProbeEnabled)
            .map((sample) => sample.videoOutputPtsGapSemantics)
            .filter(
              (semantics) =>
                semantics !== "cfr-source-pts-acquisition-gaps-at-display-link",
            ),
        ),
      ],
    },
    rendererLongTasks,
  };
}

export function summarizeCpuPerformance(cpuValues) {
  return {
    averageProcessTreePercent: roundedAverage(cpuValues),
    longestConsecutiveSamplesOver350: longestConsecutiveAbove(cpuValues, 350),
    peakProcessTreePercent: cpuValues.length ? Math.max(...cpuValues) : 0,
    sampleCount: cpuValues.length,
  };
}

function uniqueCadenceSamples(samples) {
  const seen = new Set();
  const cadence = [];
  for (const sample of samples) {
    if (!sample.cadence || typeof sample.cadence !== "object") continue;
    for (const [layer, value] of Object.entries(sample.cadence)) {
      if (!value || typeof value !== "object") continue;
      const cadenceUpdatedAt = value.cadenceUpdatedAt ?? null;
      const normalized = {
        currentTime: Number(value.currentTime) || 0,
        decodedFrameAvailabilityFps:
          Number(value.decodedFrameAvailabilityFps) || 0,
        decodedFramesAvailable: Number(value.decodedFramesAvailable) || 0,
        displayCallbackFps:
          Number(value.displayCallbackFps) || Number(value.fps) || 0,
        displayCallbacks:
          Number(value.displayCallbacks) || Number(value.frames) || 0,
        decoderPhase: String(
          value.decoderPhase ?? sample.decoderPhase ?? "unknown",
        ),
        elapsedSeconds: Number(value.elapsedSeconds) || 0,
        fps: Number(value.fps) || 0,
        fpsSemantics: String(value.fpsSemantics ?? "unknown"),
        frameProbeEnabled: value.frameProbeEnabled === true,
        frames: Number(value.frames) || 0,
        layer,
        measurement: String(value.measurement ?? "unknown"),
        mediaTimeAdvanceSeconds: Number(value.mediaTimeAdvanceSeconds) || 0,
        networkAccessLogDroppedFrames: Number(
          value.networkAccessLogDroppedFrames,
        ),
        networkAccessLogDroppedFramesMeasured:
          value.networkAccessLogDroppedFramesMeasured === true,
        playbackDeficitMs: round(
          Math.max(
            0,
            ((Number(value.elapsedSeconds) || 0) -
              (Number(value.mediaTimeAdvanceSeconds) || 0)) *
              1_000,
          ),
        ),
        playbackProgressRatio: Number(value.playbackProgressRatio) || 0,
        playing: value.playing === true,
        proxySha256: String(value.proxySha256 ?? ""),
        stalls: Number(value.stalls) || 0,
        sourceFrameRate: positiveNumber(value.sourceFrameRate),
        sourceFrameRateMode: String(value.sourceFrameRateMode ?? "unverified"),
        videoOutputPtsIntervalsMeasured: nonNegativeNumber(
          value.videoOutputPtsIntervalsMeasured,
        ),
        videoOutputPtsGapSemantics: String(
          value.videoOutputPtsGapSemantics ?? "unknown",
        ),
        videoOutputPtsGapMeasurementValid:
          value.videoOutputPtsGapMeasurementValid === true,
        videoOutputFramesAvailable: nonNegativeNumber(
          value.videoOutputFramesAvailable,
        ),
        videoOutputCfrFramesSkipped: nonNegativeNumber(
          value.videoOutputCfrFramesSkipped,
        ),
      };
      normalized.videoOutputCfrSkipRatio =
        normalized.videoOutputPtsGapMeasurementValid &&
        normalized.videoOutputPtsIntervalsMeasured > 0 &&
        normalized.videoOutputFramesAvailable > 0
          ? round(
              normalized.videoOutputCfrFramesSkipped /
                (normalized.videoOutputFramesAvailable +
                  normalized.videoOutputCfrFramesSkipped),
            )
          : null;
      normalized.sourceCadenceRatio =
        normalized.frameProbeEnabled &&
        normalized.sourceFrameRate > 0 &&
        normalized.decodedFrameAvailabilityFps > 0
          ? round(
              normalized.decodedFrameAvailabilityFps /
                normalized.sourceFrameRate,
            )
          : null;
      const signature = cadenceUpdatedAt
        ? `${String(cadenceUpdatedAt)}:${layer}`
        : JSON.stringify(normalized);
      if (seen.has(signature)) continue;
      seen.add(signature);
      cadence.push(normalized);
    }
  }
  return cadence;
}

function minimumNullable(values) {
  return values.length ? Math.min(...values) : null;
}

function maximumNullable(values) {
  return values.length ? Math.max(...values) : null;
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function nonNegativeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : -1;
}

function aggregateVideoOutputCfrSkipRatio(samples) {
  if (!samples.length) return null;
  if (
    samples.some(
      (sample) =>
        sample.videoOutputPtsGapMeasurementValid !== true ||
        sample.videoOutputPtsIntervalsMeasured < 1 ||
        sample.videoOutputFramesAvailable < 1 ||
        sample.videoOutputCfrFramesSkipped < 0,
    )
  ) {
    return null;
  }
  const available = samples.reduce(
    (total, sample) => total + sample.videoOutputFramesAvailable,
    0,
  );
  const skipped = samples.reduce(
    (total, sample) => total + sample.videoOutputCfrFramesSkipped,
    0,
  );
  return round(skipped / Math.max(1, available + skipped));
}

function round(value) {
  return Math.round(Number(value) * 1_000_000) / 1_000_000;
}

function roundedAverage(values) {
  if (!values.length) return 0;
  return (
    Math.round(
      (values.reduce((total, value) => total + value, 0) / values.length) * 10,
    ) / 10
  );
}

function longestConsecutiveAbove(values, threshold) {
  let longest = 0;
  let current = 0;
  for (const value of values) {
    current = value > threshold ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}
