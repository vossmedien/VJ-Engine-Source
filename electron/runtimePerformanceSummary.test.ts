import { beforeAll, describe, expect, it } from "vitest";

type PerformanceSummaryModule = {
  summarizeRuntimePerformance: (
    samples: unknown[],
    rendererLongTasks: unknown,
  ) => {
    cpu: {
      averageProcessTreePercent: number;
      longestConsecutiveSamplesOver350: number;
      peakProcessTreePercent: number;
    };
    decoders: { maximum: number | null };
    nativeCadence: {
      maxStalls: number | null;
      maximumPlaybackDeficitMs: number | null;
      maximumSourceCadenceRatio: number | null;
      maximumSteadyVideoOutputWindowCfrSkipRatio: number | null;
      maximumTransitionVideoOutputWindowCfrSkipRatio: number | null;
      minimumFps: number | null;
      minimumPlaybackProgressRatio: number | null;
      minimumSourceCadenceRatio: number | null;
      minimumSourceFrameRate: number | null;
      sampleCount: number;
      steadySampleCount: number;
      steadyVideoOutputCfrSkipRatio: number | null;
      transitionSampleCount: number;
      transitionVideoOutputCfrSkipRatio: number | null;
      invalidProxyCfrContractSampleCount: number;
      invalidVideoOutputPtsGapSampleCount: number;
      unmeasuredSourceCadenceSampleCount: number;
      unknownSourceFrameRateSampleCount: number;
      unexpectedMeasurements: string[];
      unexpectedVideoOutputPtsGapSemantics: string[];
      worstProgressSample: Record<string, unknown> | null;
    };
  };
};

let performanceSummary: PerformanceSummaryModule;

beforeAll(async () => {
  const modulePath: string = "../scripts/runtime-performance-summary.mjs";
  performanceSummary = await import(modulePath);
});

describe("runtime performance summary", () => {
  it("summarizes CPU, decoders and media progression without duplicate samples", () => {
    const cadence = {
      A: {
        cadenceUpdatedAt: "2026-08-28T12:00:00.000Z",
        decodedFrameAvailabilityFps: 29.8,
        decodedFramesAvailable: 89,
        displayCallbackFps: 59.5,
        displayCallbacks: 178,
        decoderPhase: "steady",
        elapsedSeconds: 3,
        fps: 59.5,
        frames: 178,
        fpsSemantics: "display-callback-cadence",
        frameProbeEnabled: true,
        measurement: "display-link-with-test-video-output-pts-probe",
        mediaTimeAdvanceSeconds: 2.94,
        networkAccessLogDroppedFrames: -1,
        networkAccessLogDroppedFramesMeasured: false,
        playbackProgressRatio: 0.98,
        playing: true,
        proxySha256: "a".repeat(64),
        stalls: 0,
        sourceFrameRate: 29.97,
        sourceFrameRateMode: "cfr",
        videoOutputPtsIntervalsMeasured: 88,
        videoOutputPtsGapSemantics:
          "cfr-source-pts-acquisition-gaps-at-display-link",
        videoOutputPtsGapMeasurementValid: true,
        videoOutputFramesAvailable: 89,
        videoOutputCfrFramesSkipped: 0,
      },
    };
    const summary = performanceSummary.summarizeRuntimePerformance(
      [
        {
          cadence,
          cpuPercent: 150,
          decoderCount: 1,
          decoderPhase: "steady",
          maxDecoderCount: 1,
        },
        {
          cadence,
          cpuPercent: 360,
          decoderCount: 2,
          decoderPhase: "steady",
          maxDecoderCount: 2,
        },
        {
          cadence: {
            B: {
              ...cadence.A,
              fps: 58,
              mediaTimeAdvanceSeconds: 2.85,
              playbackProgressRatio: 0.95,
            },
          },
          cpuPercent: 370,
          decoderCount: 1,
          decoderPhase: "steady",
          maxDecoderCount: 2,
        },
      ],
      { count: 0, maxDurationMs: 0 },
    );

    expect(summary.cpu).toMatchObject({
      averageProcessTreePercent: 293.3,
      longestConsecutiveSamplesOver350: 2,
      peakProcessTreePercent: 370,
    });
    expect(summary.decoders.maximum).toBe(2);
    expect(summary.nativeCadence).toEqual({
      maxStalls: 0,
      maximumPlaybackDeficitMs: 150,
      maximumSourceCadenceRatio: 0.994328,
      maximumSteadyVideoOutputWindowCfrSkipRatio: 0,
      maximumTransitionVideoOutputWindowCfrSkipRatio: null,
      minimumDecodedFrameAvailabilityFps: 29.8,
      minimumDisplayCallbackFps: 59.5,
      minimumFps: 58,
      minimumPlaybackProgressRatio: 0.95,
      minimumSourceCadenceRatio: 0.994328,
      minimumSourceFrameRate: 29.97,
      sampleCount: 2,
      steadySampleCount: 2,
      steadyVideoOutputCfrSkipRatio: 0,
      transitionSampleCount: 0,
      transitionVideoOutputCfrSkipRatio: null,
      invalidProxyCfrContractSampleCount: 0,
      invalidVideoOutputPtsGapSampleCount: 0,
      unmeasuredSourceCadenceSampleCount: 0,
      unknownSourceFrameRateSampleCount: 0,
      unexpectedMeasurements: [],
      unexpectedVideoOutputPtsGapSemantics: [],
      worstProgressSample: {
        currentTime: 0,
        decodedFrameAvailabilityFps: 29.8,
        decodedFramesAvailable: 89,
        displayCallbackFps: 59.5,
        displayCallbacks: 178,
        decoderPhase: "steady",
        elapsedSeconds: 3,
        fps: 58,
        frames: 178,
        layer: "B",
        fpsSemantics: "display-callback-cadence",
        frameProbeEnabled: true,
        measurement: "display-link-with-test-video-output-pts-probe",
        mediaTimeAdvanceSeconds: 2.85,
        networkAccessLogDroppedFrames: -1,
        networkAccessLogDroppedFramesMeasured: false,
        playbackDeficitMs: 150,
        playbackProgressRatio: 0.95,
        playing: true,
        proxySha256: "a".repeat(64),
        stalls: 0,
        sourceCadenceRatio: 0.994328,
        sourceFrameRate: 29.97,
        sourceFrameRateMode: "cfr",
        videoOutputPtsIntervalsMeasured: 88,
        videoOutputPtsGapSemantics:
          "cfr-source-pts-acquisition-gaps-at-display-link",
        videoOutputPtsGapMeasurementValid: true,
        videoOutputFramesAvailable: 89,
        videoOutputCfrFramesSkipped: 0,
        videoOutputCfrSkipRatio: 0,
      },
    });
  });

  it("reports missing cadence separately from a synthetic zero-fps failure", () => {
    const summary = performanceSummary.summarizeRuntimePerformance(
      [{ cadence: null, cpuPercent: 20, decoderCount: null }],
      null,
    );

    expect(summary.nativeCadence).toMatchObject({
      maxStalls: null,
      minimumFps: null,
      minimumPlaybackProgressRatio: null,
      sampleCount: 0,
      unmeasuredSourceCadenceSampleCount: 0,
      unknownSourceFrameRateSampleCount: 0,
    });
  });

  it("does not relabel cached layer cadence when only the global phase changes", () => {
    const steadyCadence = {
      cadenceUpdatedAt: "2026-08-28T12:00:00.000Z",
      decodedFrameAvailabilityFps: 30,
      decodedFramesAvailable: 90,
      decoderPhase: "steady",
      displayCallbackFps: 60,
      displayCallbacks: 180,
      elapsedSeconds: 3,
      fps: 60,
      frameProbeEnabled: true,
      measurement: "display-link-with-test-video-output-pts-probe",
      mediaTimeAdvanceSeconds: 3,
      networkAccessLogDroppedFrames: -1,
      networkAccessLogDroppedFramesMeasured: false,
      playbackProgressRatio: 1,
      playing: true,
      proxySha256: "b".repeat(64),
      stalls: 0,
      sourceFrameRate: 30,
      sourceFrameRateMode: "cfr",
      videoOutputPtsIntervalsMeasured: 89,
      videoOutputPtsGapSemantics:
        "cfr-source-pts-acquisition-gaps-at-display-link",
      videoOutputPtsGapMeasurementValid: true,
      videoOutputFramesAvailable: 90,
      videoOutputCfrFramesSkipped: 0,
    };
    const transitionCadence = {
      ...steadyCadence,
      cadenceUpdatedAt: "2026-08-28T12:00:03.000Z",
      decoderPhase: "transition",
      decodedFramesAvailable: 91,
    };

    const summary = performanceSummary.summarizeRuntimePerformance(
      [
        {
          cadence: { A: steadyCadence },
          cadenceUpdatedAt: "2026-08-28T12:00:00.000Z",
          cpuPercent: 20,
          decoderPhase: "steady",
        },
        {
          cadence: { A: steadyCadence },
          cadenceUpdatedAt: "2026-08-28T12:00:02.000Z",
          cpuPercent: 20,
          decoderPhase: "transition",
        },
        {
          cadence: { A: transitionCadence },
          cadenceUpdatedAt: "2026-08-28T12:00:03.000Z",
          cpuPercent: 20,
          decoderPhase: "steady",
        },
      ],
      null,
    );

    expect(summary.nativeCadence).toMatchObject({
      sampleCount: 2,
      steadySampleCount: 1,
      transitionSampleCount: 1,
    });

    const legacyCadence = { ...steadyCadence, cadenceUpdatedAt: undefined };
    const legacySummary = performanceSummary.summarizeRuntimePerformance(
      [
        {
          cadence: { A: legacyCadence },
          cadenceUpdatedAt: "2026-08-28T12:00:00.000Z",
          cpuPercent: 20,
          decoderPhase: "steady",
        },
        {
          cadence: { A: legacyCadence },
          cadenceUpdatedAt: "2026-08-28T12:00:02.000Z",
          cpuPercent: 20,
          decoderPhase: "transition",
        },
      ],
      null,
    );
    expect(legacySummary.nativeCadence).toMatchObject({
      sampleCount: 1,
      steadySampleCount: 1,
      transitionSampleCount: 0,
    });
  });
});
