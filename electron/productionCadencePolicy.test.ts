import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

type CadencePolicyModule = {
  assertProductionMicCadenceReport: (report: unknown) => void;
  nativeCadenceSampleKey: (cadence: unknown, layer: string) => string;
  sourceCadenceMatches: (cadence: unknown) => boolean;
  summarizeNativeCadenceSamples: (
    samples: Array<Record<string, unknown>>,
  ) => Record<string, unknown> | null;
  waitForNativeCadence: (options: {
    decoderPhase?: string | string[];
    layerKey: string;
    minimumElapsedSeconds?: number;
    runtimeRoot: string;
    timeoutMs: number;
  }) => Promise<Record<string, unknown> | null>;
};

let policy: CadencePolicyModule;

beforeAll(async () => {
  const modulePath: string = "../scripts/production-cadence-policy.mjs";
  policy = await import(modulePath);
});

describe("production cadence policy", () => {
  it("requires real media progression and the one-two-one decoder lifecycle", () => {
    const report = validReport();
    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();

    report.cadence.mediaTimeAdvanceSeconds = 4;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow(
      "production microphone cadence smoke failed",
    );

    report.cadence.mediaTimeAdvanceSeconds = 8.8;
    report.cadence.minPlaybackProgressRatio = 0.84;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("never accepts Electron fallback as the production native gate", () => {
    const report = validReport();
    report.outputEngine = "electron";

    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow(
      "production microphone cadence smoke failed",
    );
  });

  it("deduplicates cached native cadence by its layer event, not global status writes", () => {
    const cadence = {
      cadenceUpdatedAt: "2026-08-28T12:00:00.000Z",
      frames: 180,
    };
    expect(policy.nativeCadenceSampleKey(cadence, "A")).toBe(
      "2026-08-28T12:00:00.000Z:A",
    );
    expect(policy.nativeCadenceSampleKey(cadence, "A")).toBe(
      policy.nativeCadenceSampleKey(cadence, "A"),
    );
    expect(
      policy.nativeCadenceSampleKey(
        { ...cadence, cadenceUpdatedAt: "2026-08-28T12:00:03.000Z" },
        "A",
      ),
    ).not.toBe(policy.nativeCadenceSampleKey(cadence, "A"));
  });

  it("rejects renderer stalls and sustained process overload", () => {
    const report = validReport();
    report.performance.rendererLongTasks.maxDurationMs = 100.001;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();

    report.performance.rendererLongTasks.maxDurationMs = 0;
    report.performance.cpu.longestConsecutiveSamplesOver350 = 3;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("enforces the explicit steady and transition output-skip budgets", () => {
    const report = validReport();
    report.cadence.videoOutputCfrSkipRatio = 0.005;
    report.nativeTransitionCadence.videoOutputCfrSkipRatio = 0.01;
    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();

    report.cadence.videoOutputCfrSkipRatio = 0.0051;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
    report.cadence.videoOutputCfrSkipRatio = 0;
    report.nativeTransitionCadence.videoOutputCfrSkipRatio = 0.0101;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("rejects playback deficits and event-loop delay over 100 ms", () => {
    const report = validReport();
    report.cadence.maximumPlaybackDeficitMs = 250;
    report.nativeTransitionCadence.maximumPlaybackDeficitMs = 250;
    report.performance.rendererLongTasks.eventLoopDelay.maxDelayMs = 100;
    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();

    report.nativeTransitionCadence.maximumPlaybackDeficitMs = 250.001;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
    report.nativeTransitionCadence.maximumPlaybackDeficitMs = 200;
    report.performance.rendererLongTasks.eventLoopDelay.maxDelayMs = 100.001;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("requires measured local, remote and transport acknowledgement evidence", () => {
    const report = validReport();
    report.performance.commandAck.local.passed = false;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
    report.performance.commandAck.local.passed = true;
    report.performance.remoteTransport.passed = false;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("requires the exact playlist proxies to match verified CFR hashes", () => {
    const report = validReport();
    report.proxyContract.passed = false;

    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("requires decoded native cadence to match a known source frame rate", () => {
    const report = validReport();
    expect(policy.sourceCadenceMatches(report.cadence)).toBe(true);
    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();

    report.cadence.sourceFrameRate = 0;
    expect(policy.sourceCadenceMatches(report.cadence)).toBe(false);
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();

    report.cadence.sourceFrameRate = 60;
    expect(policy.sourceCadenceMatches(report.cadence)).toBe(false);
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();

    report.cadence.decodedFrameAvailabilityFps = 51;
    expect(policy.sourceCadenceMatches(report.cadence)).toBe(true);
  });

  it("aggregates source frame rate and decoded source cadence separately from display callbacks", () => {
    const cadence = policy.summarizeNativeCadenceSamples(
      Array.from({ length: 3 }, () => ({
        decodedFramesAvailable: 72,
        displayCallbacks: 180,
        elapsedSeconds: 3,
        frameProbeEnabled: true,
        frames: 180,
        measurement: "display-link-with-test-video-output-pts-probe",
        mediaTimeAdvanceSeconds: 2.95,
        proxySha256: "a".repeat(64),
        sourceFrameRate: 23.976,
        sourceFrameRateMode: "cfr",
        stalls: 0,
        videoOutputPtsIntervalsMeasured: 71,
        videoOutputPtsGapSemantics:
          "cfr-source-pts-acquisition-gaps-at-display-link",
        videoOutputPtsGapMeasurementValid: true,
        videoOutputFramesAvailable: 72,
        videoOutputCfrFramesSkipped: 0,
      })),
    );

    expect(cadence).toMatchObject({
      decodedFrameAvailabilityFps: 24,
      displayCallbackFps: 60,
      sourceCadenceRatio: 1.001,
      sourceFrameRate: 23.976,
    });
  });

  it("fails closed when later cadence samples change measurement semantics", () => {
    const cadence = policy.summarizeNativeCadenceSamples([
      nativeCadenceSample(),
      nativeCadenceSample({
        measurement: "foreign-probe",
        proxySha256: "b".repeat(64),
      }),
      nativeCadenceSample({
        sourceFrameRateMode: "unverified",
        videoOutputPtsGapSemantics: "foreign-gap-semantics",
      }),
    ]);

    expect(cadence).toMatchObject({
      measurement: "mixed-or-missing",
      proxySha256: "mixed-or-missing",
      sourceFrameRateMode: "mixed-or-missing",
      videoOutputPtsGapSemantics: "mixed-or-missing",
    });

    const report = validReport();
    report.cadence = { ...report.cadence, ...cadence };
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });

  it("collects only cadence windows from the requested decoder phase", async () => {
    const runtimeRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-native-phase-"),
    );
    const logsRoot = path.join(runtimeRoot, "logs");
    fs.mkdirSync(logsRoot, { recursive: true });
    fs.writeFileSync(
      path.join(logsRoot, "native-output-status.json"),
      JSON.stringify({
        engine: "avfoundation",
        layers: {
          A: {
            ...nativeCadenceSample({ decoderPhase: "transition" }),
            cadenceUpdatedAt: "2026-08-31T12:00:00.000Z",
          },
        },
        pid: process.pid,
        running: true,
      }),
    );

    try {
      await expect(
        policy.waitForNativeCadence({
          decoderPhase: "steady",
          layerKey: "A",
          minimumElapsedSeconds: 2.8,
          runtimeRoot,
          timeoutMs: 150,
        }),
      ).resolves.toBeNull();
      await expect(
        policy.waitForNativeCadence({
          decoderPhase: "transition",
          layerKey: "A",
          minimumElapsedSeconds: 2.8,
          runtimeRoot,
          timeoutMs: 500,
        }),
      ).resolves.toMatchObject({
        elapsedSeconds: 3,
        measurement: "display-link-with-test-video-output-pts-probe",
      });
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("accepts smooth real-time progression at a 24 fps source cadence", () => {
    const report = validReport();
    report.cadence.sourceFrameRate = 24;
    report.cadence.decodedFrameAvailabilityFps = 23.8;
    report.cadence.sourceCadenceRatio = 0.992;
    report.cadence.presentedFps = 23.8;
    report.cadence.mediaTimeAdvanceSeconds = 8.7;
    report.cadence.playbackProgressRatio = 0.967;

    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();
  });

  it("treats display-link callbacks as diagnostics for native playback", () => {
    const report = validReport();
    report.cadence.presentedFps = 18;
    report.cadence.budgetMissedFrames = 240;
    report.nativeTransitionCadence.presentedFps = 22;
    report.nativeTransitionCadence.budgetMissedFrames = 180;

    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();
  });

  it("accepts an expanded library when every playlist asset is unique", () => {
    const report = validReport();
    report.playlist.count = 6;
    report.playlist.uniqueAssetCount = 6;
    report.playlist.titles.push("Underground Club");

    expect(() => policy.assertProductionMicCadenceReport(report)).not.toThrow();

    report.playlist.uniqueAssetCount = 5;
    expect(() => policy.assertProductionMicCadenceReport(report)).toThrow();
  });
});

function validReport() {
  const cadence = {
    budgetMissedFrames: 0,
    elapsedSeconds: 9,
    filter: "none",
    decodedFrameAvailabilityFps: 30,
    decodedFramesAvailable: 270,
    displayCallbackFps: 59,
    frameProbeEnabled: true,
    measurement: "display-link-with-test-video-output-pts-probe",
    mediaTimeAdvanceSeconds: 8.8,
    maximumPlaybackDeficitMs: 200,
    minPlaybackProgressRatio: 0.95,
    playbackProgressRatio: 0.978,
    paused: false,
    playbackRate: 1,
    presentedFps: 59,
    proxySha256: "a".repeat(64),
    readyState: 4,
    sourceCadenceRatio: 1,
    sourceFrameRate: 30,
    sourceFrameRateMode: "cfr",
    stalls: 0,
    transform: "none",
    videoOutputPtsIntervalsMeasured: 269,
    videoOutputPtsGapSemantics:
      "cfr-source-pts-acquisition-gaps-at-display-link",
    videoOutputPtsGapMeasurementValid: true,
    videoOutputFramesAvailable: 270,
    videoOutputCfrFramesSkipped: 0,
    videoOutputCfrSkipRatio: 0,
  };
  return {
    cadence: { ...cadence },
    memory: { peakRssMb: 700 },
    microphone: { mode: "live", status: "running" },
    nativeTransitionCadence: { ...cadence },
    output: { changed: true },
    outputEngine: "avfoundation",
    performance: {
      cpu: {
        averageProcessTreePercent: 90,
        longestConsecutiveSamplesOver350: 0,
      },
      decoders: {
        settled: { count: 1 },
        steady: { count: 1 },
        transition: { count: 2 },
      },
      commandAck: {
        local: { passed: true },
        remote: { passed: true },
      },
      remoteTransport: { passed: true },
      rendererLongTasks: {
        eventLoopDelay: { maxDelayMs: 2, sampleCount: 20 },
        maxDurationMs: 0,
      },
    },
    playlist: {
      count: 5,
      titles: ["One", "Two", "Three", "Four", "Five"],
      uniqueAssetCount: 5,
    },
    processCleanup: { appTreeGone: true, remainingPids: [] },
    proxyContract: { passed: true, verifiedAssetCount: 5 },
    runtimeWorkers: [],
    stopped: { mode: "idle" },
  };
}

function nativeCadenceSample(overrides: Record<string, unknown> = {}) {
  return {
    decodedFrameAvailabilityFps: 30,
    decodedFramesAvailable: 90,
    displayCallbackFps: 60,
    displayCallbacks: 180,
    elapsedSeconds: 3,
    fps: 60,
    fpsSemantics: "display-callback-cadence",
    frameProbeEnabled: true,
    frames: 180,
    measurement: "display-link-with-test-video-output-pts-probe",
    mediaTimeAdvanceSeconds: 2.95,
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
