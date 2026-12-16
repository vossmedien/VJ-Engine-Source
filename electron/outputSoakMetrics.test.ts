import { beforeAll, describe, expect, it } from "vitest";

type MetricsModule = {
  evaluateControlReactCommitGate: (input: unknown) => {
    missingCountSurfaces: string[];
    missingRegisteredSurfaces: string[];
    overBudgetSurfaces: string[];
    passed: boolean;
    ratesPerSecond: Record<string, number | null>;
  };
  evaluateOutputMemoryStability: (
    memory: Record<string, unknown>,
    cleanupRssMb: number | null,
  ) => {
    cleanupPassed: boolean;
    cleanupRatio: number | null;
    passed: boolean;
    trendPassed: boolean;
  };
  summarizeOutputMemory: (
    samples: Array<{ atMs: number; rssMb: number }>,
    options: { maxGrowthMb: number; maxRssMb: number; warmupSamples: number },
    measurementStartIndex?: number,
  ) => Record<string, number>;
  strictOutputSoakCapacityPassed: (
    host: Record<string, unknown>,
    runtime: Record<string, unknown>,
  ) => boolean;
  summarizeOutputSoakCoverage: (input: Record<string, unknown>) => {
    minimumCadenceSamples: number;
    minimumPostWarmupResourceSamples: number;
    passed: boolean;
  };
};

let metrics: MetricsModule;

beforeAll(async () => {
  const modulePath: string = "../scripts/output-soak-metrics.mjs";
  metrics = await import(modulePath);
});

describe("output soak metrics", () => {
  it("measures growth only after the explicit measurement warm-up", () => {
    const summary = metrics.summarizeOutputMemory(
      [500, 900, 1_000, 1_020, 1_060].map((rssMb, index) => ({
        atMs: index * 60_000,
        rssMb,
      })),
      { maxGrowthMb: 150, maxRssMb: 1_600, warmupSamples: 1 },
      1,
    );

    expect(summary).toMatchObject({
      measurementStartSample: 1,
      peakRssMb: 1_060,
      postWarmupGrowthMb: 60,
      postWarmupPeakGrowthMb: 60,
      postWarmupSamples: 3,
      warmupSamples: 2,
    });
  });

  it("does not mistake a transient process-tree dip for memory growth", () => {
    const summary = metrics.summarizeOutputMemory(
      [767, 521, 780, 584].map((rssMb, index) => ({
        atMs: index * 20_000,
        rssMb,
      })),
      { maxGrowthMb: 150, maxRssMb: 1_600, warmupSamples: 0 },
    );

    expect(summary).toMatchObject({
      postWarmupGrowthMb: -183,
      postWarmupMinRssMb: 521,
      postWarmupPeakGrowthMb: 13,
      postWarmupPeakRssMb: 780,
      postWarmupStartRssMb: 767,
    });
  });

  it("enforces the long-run slope and post-cleanup RSS limits", () => {
    expect(
      metrics.evaluateOutputMemoryStability(
        { postWarmupStartRssMb: 800, trendMbPerMinute: 0.5 },
        920,
      ),
    ).toMatchObject({
      cleanupPassed: true,
      cleanupRatio: 1.15,
      passed: true,
      trendPassed: true,
    });
    expect(
      metrics.evaluateOutputMemoryStability(
        { postWarmupStartRssMb: 800, trendMbPerMinute: 0.51 },
        920,
      ),
    ).toMatchObject({ passed: false, trendPassed: false });
    expect(
      metrics.evaluateOutputMemoryStability(
        { postWarmupStartRssMb: 800, trendMbPerMinute: -1 },
        921,
      ),
    ).toMatchObject({ cleanupPassed: false, passed: false });
    expect(
      metrics.evaluateOutputMemoryStability(
        { postWarmupStartRssMb: 800, trendMbPerMinute: 0 },
        null,
      ).passed,
    ).toBe(false);
  });

  it("requires meaningful resource, steady and real transition coverage", () => {
    const base = {
      cadenceRequired: true,
      holdMs: 5_000,
      iterations: 360,
      postWarmupResourceSamples: 680,
      sampleMs: 2_000,
      warmupSamples: 5,
    };
    const covered = metrics.summarizeOutputSoakCoverage({
      ...base,
      nativeCadence: {
        sampleCount: 180,
        steadySampleCount: 170,
        transitionSampleCount: 10,
      },
    });
    expect(covered).toMatchObject({
      minimumCadenceSamples: 180,
      minimumPostWarmupResourceSamples: 671,
      passed: true,
    });

    expect(
      metrics.summarizeOutputSoakCoverage({
        ...base,
        nativeCadence: {
          sampleCount: 180,
          steadySampleCount: 180,
          transitionSampleCount: 0,
        },
      }).passed,
    ).toBe(false);
    expect(
      metrics.summarizeOutputSoakCoverage({
        ...base,
        nativeCadence: {
          sampleCount: 179,
          steadySampleCount: 170,
          transitionSampleCount: 9,
        },
      }).passed,
    ).toBe(false);
  });

  it("requires CPU admission and rejects foreign saturation or overrides", () => {
    const host = {
      busy: false,
      policy: "aggregate-cpu-v1",
      cpuPercent: 25,
      limit: 80,
      sampleCount: 3,
      overridden: false,
    };
    const runtime = {
      policy: "aggregate-cpu-v1",
      sampleCount: 50,
      limit: 80,
      maxCpuPercent: 95,
      foreignBusySampleCount: 0,
      overriddenSampleCount: 0,
    };
    expect(metrics.strictOutputSoakCapacityPassed(host, runtime)).toBe(true);
    expect(
      metrics.strictOutputSoakCapacityPassed(
        { ...host, overridden: true },
        runtime,
      ),
    ).toBe(false);
    expect(
      metrics.strictOutputSoakCapacityPassed(host, {
        ...runtime,
        foreignBusySampleCount: 1,
      }),
    ).toBe(false);
    expect(
      metrics.strictOutputSoakCapacityPassed(
        { ...host, cpuPercent: 80 },
        runtime,
      ),
    ).toBe(false);
  });

  it("requires every control commit surface and enforces per-surface rates", () => {
    const passing = metrics.evaluateControlReactCommitGate({
      bySurface: {
        "app-root": 59,
        "control-live-runtime": 149,
        "control-live-workspace": 19,
        "control-shell": 20,
      },
      measuredDurationMs: 10_000,
      registeredSurfaces: [
        "app-root",
        "control-live-runtime",
        "control-live-workspace",
        "control-shell",
      ],
    });
    expect(passing).toMatchObject({
      missingCountSurfaces: [],
      missingRegisteredSurfaces: [],
      overBudgetSurfaces: [],
      passed: true,
      ratesPerSecond: {
        "app-root": 5.9,
        "control-live-runtime": 14.9,
        "control-live-workspace": 1.9,
        "control-shell": 2,
      },
    });

    expect(
      metrics.evaluateControlReactCommitGate({
        bySurface: {
          "app-root": 61,
          "control-live-runtime": 151,
          "control-live-workspace": 21,
          "control-shell": 20,
        },
        measuredDurationMs: 10_000,
        registeredSurfaces: [
          "app-root",
          "control-live-runtime",
          "control-live-workspace",
          "control-shell",
        ],
      }),
    ).toMatchObject({
      overBudgetSurfaces: [
        "app-root",
        "control-live-runtime",
        "control-live-workspace",
      ],
      passed: false,
    });
  });

  it("fails closed when commit measurement or registration is incomplete", () => {
    expect(metrics.evaluateControlReactCommitGate(null)).toMatchObject({
      missingCountSurfaces: [
        "app-root",
        "control-live-runtime",
        "control-live-workspace",
        "control-shell",
      ],
      missingRegisteredSurfaces: [
        "app-root",
        "control-live-runtime",
        "control-live-workspace",
        "control-shell",
      ],
      passed: false,
    });
    expect(
      metrics.evaluateControlReactCommitGate({
        bySurface: {
          "app-root": 0,
          "control-live-runtime": 0,
          "control-live-workspace": 0,
          "control-shell": 0,
        },
        measuredDurationMs: 999,
        registeredSurfaces: [
          "app-root",
          "control-live-runtime",
          "control-live-workspace",
          "control-shell",
        ],
      }).passed,
    ).toBe(false);
  });
});
