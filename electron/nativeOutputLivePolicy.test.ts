import { beforeAll, describe, expect, it } from "vitest";

type NativePolicyModule = {
  evaluateNativeOutputCadence: (
    cadence: unknown,
    options: {
      cfrSkipRateLimit: number;
      expectedSourceFrameRate: number;
      minimumSamples?: number;
    },
  ) => { failures: string[]; passed: boolean };
  selectNativeCadenceEvents: (
    events: unknown[],
    options: {
      decoderPhase?: string | string[];
      endIndex: number;
      layer: string;
      startIndex: number;
    },
  ) => unknown[];
  summarizeNativeOutputCadence: (
    samples: unknown[],
    options: {
      expectedSourceFrameRate: number;
      minimumElapsedSeconds?: number;
      minimumSamples?: number;
    },
  ) => Record<string, unknown> | null;
};

let policy: NativePolicyModule;

beforeAll(async () => {
  const modulePath: string = "../scripts/native-output-live-policy.mjs";
  policy = await import(modulePath);
});

describe("native output live cadence gate", () => {
  it("accepts measured steady cadence that matches the source", () => {
    const cadence = policy.summarizeNativeOutputCadence(
      Array.from({ length: 3 }, () => sample()),
      { expectedSourceFrameRate: 30 },
    );

    expect(
      policy.evaluateNativeOutputCadence(cadence, {
        cfrSkipRateLimit: 0.005,
        expectedSourceFrameRate: 30,
        minimumSamples: 3,
      }),
    ).toEqual({ failures: [], passed: true });
  });

  it("keeps waiting for a steady window until it has the gated sample count", () => {
    const longFirst = sample({
      decodedFramesAvailable: 174,
      displayCallbacks: 348,
      elapsedSeconds: 5.8,
      frames: 348,
      mediaTimeAdvanceSeconds: 5.75,
      videoOutputFramesAvailable: 174,
      videoOutputPtsIntervalsMeasured: 173,
    });

    expect(
      policy.summarizeNativeOutputCadence([longFirst, sample()], {
        expectedSourceFrameRate: 30,
        minimumSamples: 3,
      }),
    ).toBeNull();
    expect(
      policy.summarizeNativeOutputCadence([longFirst, sample(), sample()], {
        expectedSourceFrameRate: 30,
        minimumSamples: 3,
      }),
    ).not.toBeNull();
  });

  it("fails closed for unmeasured gaps, excess skips and playback deficit", () => {
    const unmeasured = policy.summarizeNativeOutputCadence(
      [
        sample({
          videoOutputPtsIntervalsMeasured: 0,
          videoOutputPtsGapMeasurementValid: false,
        }),
      ],
      { expectedSourceFrameRate: 30, minimumElapsedSeconds: 2.8 },
    );
    expect(
      policy.evaluateNativeOutputCadence(unmeasured, {
        cfrSkipRateLimit: 0.01,
        expectedSourceFrameRate: 30,
      }),
    ).toMatchObject({
      failures: expect.arrayContaining(["unmeasured-video-output-frame-gaps"]),
      passed: false,
    });

    const degraded = policy.summarizeNativeOutputCadence(
      [
        sample({
          mediaTimeAdvanceSeconds: 2.6,
          videoOutputCfrFramesSkipped: 2,
        }),
      ],
      { expectedSourceFrameRate: 30, minimumElapsedSeconds: 2.8 },
    );
    expect(
      policy.evaluateNativeOutputCadence(degraded, {
        cfrSkipRateLimit: 0.01,
        expectedSourceFrameRate: 30,
      }),
    ).toMatchObject({
      failures: expect.arrayContaining([
        "video-output-cfr-skip-rate-budget",
        "playback-deficit-budget",
      ]),
      passed: false,
    });
  });

  it("rejects cadence without a verified CFR proxy hash contract", () => {
    const cadence = policy.summarizeNativeOutputCadence(
      [sample({ proxySha256: "", sourceFrameRateMode: "unverified" })],
      { expectedSourceFrameRate: 30, minimumElapsedSeconds: 2.8 },
    );

    expect(
      policy.evaluateNativeOutputCadence(cadence, {
        cfrSkipRateLimit: 0.01,
        expectedSourceFrameRate: 30,
      }),
    ).toMatchObject({
      failures: expect.arrayContaining([
        "unverified-proxy-frame-rate-mode",
        "unverified-proxy-sha256",
      ]),
      passed: false,
    });
  });

  it("uses only cadence events emitted inside the decoder transition window", () => {
    const events = [
      sample({ decoderPhase: "steady", layer: "A" }),
      { count: 2, event: "decoder-state", phase: "transition" },
      sample({ decoderPhase: "transition", layer: "A" }),
      sample({ decoderPhase: "transition", layer: "B" }),
      { count: 1, event: "decoder-state", phase: "settled" },
      sample({ decoderPhase: "settled", layer: "B" }),
    ];

    expect(
      policy.selectNativeCadenceEvents(events, {
        endIndex: 4,
        decoderPhase: "transition",
        layer: "B",
        startIndex: 1,
      }),
    ).toEqual([events[3]]);
  });

  it("accepts a short terminal transition sample but not a short periodic sample", () => {
    const shortPeriodic = sample({
      decoderPhase: "transition",
      elapsedSeconds: 1.6,
    });
    const shortCompletion = sample({
      decoderPhase: "transition",
      elapsedSeconds: 1.6,
      phaseComplete: true,
    });

    expect(
      policy.selectNativeCadenceEvents([shortPeriodic, shortCompletion], {
        decoderPhase: "transition",
        endIndex: 2,
        layer: "A",
        startIndex: 0,
      }),
    ).toEqual([shortCompletion]);
  });

  it("requires the terminal marker and at least 7.5 seconds per transition deck", () => {
    const transitionSample = (overrides: Record<string, unknown> = {}) =>
      sample({ decoderPhase: "transition", ...overrides });
    const terminalSample = (elapsedSeconds: number) =>
      transitionSample({
        decodedFramesAvailable: Math.round(elapsedSeconds * 30),
        displayCallbacks: Math.round(elapsedSeconds * 60),
        elapsedSeconds,
        frames: Math.round(elapsedSeconds * 60),
        mediaTimeAdvanceSeconds: elapsedSeconds - 0.02,
        phaseComplete: true,
        videoOutputFramesAvailable: Math.round(elapsedSeconds * 30),
        videoOutputPtsIntervalsMeasured: Math.max(
          1,
          Math.round(elapsedSeconds * 30) - 1,
        ),
      });

    expect(
      policy.summarizeNativeOutputCadence(
        [transitionSample(), transitionSample(), terminalSample(1.4)],
        { expectedSourceFrameRate: 30, minimumElapsedSeconds: 2.8 },
      ),
    ).toBeNull();
    expect(
      policy.summarizeNativeOutputCadence(
        [transitionSample(), transitionSample(), transitionSample()],
        { expectedSourceFrameRate: 30, minimumElapsedSeconds: 2.8 },
      ),
    ).toBeNull();

    const cadence = policy.summarizeNativeOutputCadence(
      [transitionSample(), transitionSample(), terminalSample(1.6)],
      { expectedSourceFrameRate: 30, minimumElapsedSeconds: 2.8 },
    );
    expect(cadence).toMatchObject({
      decoderPhase: "transition",
      elapsedSeconds: 7.6,
      phaseComplete: true,
    });
    expect(
      policy.evaluateNativeOutputCadence(cadence, {
        cfrSkipRateLimit: 0.01,
        expectedSourceFrameRate: 30,
      }),
    ).toEqual({ failures: [], passed: true });
  });
});

function sample(overrides: Record<string, unknown> = {}) {
  return {
    decodedFrameAvailabilityFps: 30,
    decoderPhase: "steady",
    decodedFramesAvailable: 90,
    displayCallbackFps: 60,
    displayCallbacks: 180,
    elapsedSeconds: 3,
    event: "cadence",
    fps: 60,
    fpsSemantics: "display-callback-cadence",
    frameProbeEnabled: true,
    frames: 180,
    layer: "A",
    measurement: "display-link-with-test-video-output-pts-probe",
    mediaTimeAdvanceSeconds: 2.95,
    phaseComplete: false,
    playing: true,
    proxySha256: "a".repeat(64),
    sourceFrameRate: 30,
    sourceFrameRateMode: "cfr",
    stalls: 0,
    videoOutputPtsIntervalsMeasured: 89,
    videoOutputPtsGapSemantics:
      "cfr-source-pts-acquisition-gaps-at-display-link",
    videoOutputPtsGapMeasurementValid: true,
    videoOutputFramesAvailable: 90,
    videoOutputCfrFramesSkipped: 0,
    ...overrides,
  };
}
