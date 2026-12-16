import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

type DiskLimits = {
  maxDiskGrowthMb: number;
  minFreeDiskMb: number;
};

type DiskSample = {
  atMs: number;
  availableMb: number;
  runtimeMeasuredAtMs?: number;
  runtimeUsedMb: number;
  totalMb: number;
};

type ProcessRow = {
  command: string;
  pgid: number;
  pid: number;
  ppid: number;
  rssKb: number;
};

type NetworkSmokeHelpers = {
  filterProcessesByCommandFragment: (
    table: ProcessRow[],
    fragment: string,
    excludedPids?: number[],
    excludedPgids?: number[],
  ) => Array<{
    command: string;
    pgid: number;
    pid: number;
    ppid: number;
    rssMb: number;
  }>;
  recordDiskSample: (
    samples: DiskSample[],
    sample: DiskSample,
    limits: DiskLimits,
  ) => DiskSample;
  summarizeDisk: (
    samples: DiskSample[],
    limits: DiskLimits,
  ) => {
    endAvailableMb: number;
    maxFilesystemAvailableDropMb: number;
    maxObservedGrowthMb: number;
    maxRuntimeUsedMb: number;
    minAvailableMb: number;
    sampleCount: number;
    startAvailableMb: number;
  };
};

type NetworkSmokeArgs = {
  parseNetworkSmokeArgs: (
    argv: string[],
    options: { root: string; supportedProviderIds: string[] },
  ) => {
    cacheQuotaMb: number;
    jointProviders: boolean;
    longrunTimeoutMs: number;
    maxDiskGrowthMb: number;
    maxRendererRssMb: number;
    maxRssMb: number;
    maxSteps: number;
    maxStepsConfigured: boolean;
    minFreeDiskMb: number;
    progressJsonl: string;
    providers: string[];
  };
};

let argsModule: NetworkSmokeArgs;
let helpers: NetworkSmokeHelpers;

beforeAll(async () => {
  // @ts-expect-error Smoke support files intentionally remain plain ESM.
  argsModule = await import("../scripts/network-smoke-args.mjs");
  // @ts-expect-error Smoke support files intentionally remain plain ESM.
  helpers = await import("../scripts/network-smoke-helpers.mjs");
});

describe("network smoke disk guard", () => {
  const limits = { maxDiskGrowthMb: 6144, minFreeDiskMb: 4096 };

  it("reports start, minimum, end, and maximum observed growth", () => {
    const samples: DiskSample[] = [];
    helpers.recordDiskSample(
      samples,
      {
        atMs: 1,
        availableMb: 15_000,
        runtimeUsedMb: 10,
        totalMb: 926_000,
      },
      limits,
    );
    helpers.recordDiskSample(
      samples,
      {
        atMs: 2,
        availableMb: 12_750.04,
        runtimeUsedMb: 260.04,
        totalMb: 926_000,
      },
      limits,
    );
    helpers.recordDiskSample(
      samples,
      {
        atMs: 3,
        availableMb: 13_000,
        runtimeUsedMb: 210,
        totalMb: 926_000,
      },
      limits,
    );

    expect(helpers.summarizeDisk(samples, limits)).toMatchObject({
      endAvailableMb: 13_000,
      maxFilesystemAvailableDropMb: 2250,
      maxObservedGrowthMb: 250,
      maxRuntimeUsedMb: 260,
      minAvailableMb: 12_750,
      sampleCount: 3,
      startAvailableMb: 15_000,
    });
  });

  it("stops before either free-space or growth limit is exceeded", () => {
    const freeSpaceSamples: DiskSample[] = [];
    expect(() =>
      helpers.recordDiskSample(
        freeSpaceSamples,
        {
          atMs: 1,
          availableMb: 4095.9,
          runtimeUsedMb: 0,
          totalMb: 926_000,
        },
        limits,
      ),
    ).toThrow("disk free limit breached");

    const growthSamples: DiskSample[] = [];
    helpers.recordDiskSample(
      growthSamples,
      {
        atMs: 1,
        availableMb: 15_000,
        runtimeUsedMb: 10,
        totalMb: 926_000,
      },
      limits,
    );
    expect(() =>
      helpers.recordDiskSample(
        growthSamples,
        {
          atMs: 2,
          availableMb: 14_900,
          runtimeUsedMb: 6154.1,
          totalMb: 926_000,
        },
        limits,
      ),
    ).toThrow("disk growth limit exceeded");
  });

  it("does not attribute unrelated filesystem usage to the runtime", () => {
    const samples: DiskSample[] = [];
    helpers.recordDiskSample(
      samples,
      {
        atMs: 1,
        availableMb: 15_000,
        runtimeUsedMb: 10,
        totalMb: 926_000,
      },
      limits,
    );

    expect(() =>
      helpers.recordDiskSample(
        samples,
        {
          atMs: 2,
          availableMb: 8000,
          runtimeUsedMb: 260,
          totalMb: 926_000,
        },
        limits,
      ),
    ).not.toThrow();
    expect(helpers.summarizeDisk(samples, limits)).toMatchObject({
      maxFilesystemAvailableDropMb: 7000,
      maxObservedGrowthMb: 250,
    });
  });
});

describe("network smoke process cleanup", () => {
  it("never targets the resume smoke process itself", () => {
    const runtimeRoot = "/private/tmp/vj-network-resume";
    const rows: ProcessRow[] = [
      {
        command: `node scripts/set-autopilot-network-smoke.mjs --data-dir ${runtimeRoot}`,
        pgid: 100,
        pid: 100,
        ppid: 1,
        rssKb: 1024,
      },
      {
        command: `zsh -c node scripts/set-autopilot-network-smoke.mjs --data-dir ${runtimeRoot}`,
        pgid: 100,
        pid: 99,
        ppid: 1,
        rssKb: 512,
      },
      {
        command: `python -m vj_engine curator run --data-dir ${runtimeRoot}`,
        pgid: 200,
        pid: 201,
        ppid: 200,
        rssKb: 2048,
      },
    ];

    expect(
      helpers.filterProcessesByCommandFragment(rows, runtimeRoot, [100], [100]),
    ).toEqual([expect.objectContaining({ pid: 201, pgid: 200, rssMb: 2 })]);
  });
});

describe("network smoke arguments", () => {
  it("normalizes providers and resolves guarded longrun output paths", () => {
    const root = "/tmp/vj engine";
    const parsed = argsModule.parseNetworkSmokeArgs(
      [
        "--providers",
        "youtube,pexels,youtube",
        "--joint-providers",
        "--longrun-timeout-ms",
        "7200000",
        "--cache-quota-mb",
        "256",
        "--data-dir",
        "runtime/existing",
        "--min-free-disk-mb",
        "8192",
        "--max-disk-growth-mb",
        "2048",
        "--max-rss-mb",
        "4096",
        "--max-renderer-rss-mb",
        "1536",
        "--progress-jsonl",
        "outputs/longrun.progress.jsonl",
        "--start-stock-page",
        "26",
      ],
      {
        root,
        supportedProviderIds: ["youtube", "pexels", "pixabay"],
      },
    );

    expect(parsed).toMatchObject({
      cacheQuotaMb: 256,
      dataDir: path.join(root, "runtime/existing"),
      jointProviders: true,
      longrunTimeoutMs: 7_200_000,
      maxDiskGrowthMb: 2048,
      maxRendererRssMb: 1536,
      maxRssMb: 4096,
      maxSteps: 12,
      maxStepsConfigured: false,
      minFreeDiskMb: 8192,
      progressJsonl: path.join(root, "outputs/longrun.progress.jsonl"),
      providers: ["youtube", "pexels"],
      startStockPage: 26,
    });
  });

  it("only marks the continuation budget configured when explicitly passed", () => {
    const options = {
      root: "/tmp/vj-engine",
      supportedProviderIds: ["youtube", "pexels", "pixabay"],
    };

    expect(argsModule.parseNetworkSmokeArgs([], options)).toMatchObject({
      maxSteps: 12,
      maxStepsConfigured: false,
    });
    expect(
      argsModule.parseNetworkSmokeArgs(["--max-steps", "24"], options),
    ).toMatchObject({
      maxSteps: 24,
      maxStepsConfigured: true,
    });
  });

  it("rejects unsupported and empty provider sets", () => {
    const options = {
      root: "/tmp/vj-engine",
      supportedProviderIds: ["youtube", "pexels", "pixabay"],
    };

    expect(() =>
      argsModule.parseNetworkSmokeArgs(["--providers", "vimeo"], options),
    ).toThrow("Unsupported provider");
    expect(() =>
      argsModule.parseNetworkSmokeArgs(["--providers", ""], options),
    ).toThrow("At least one provider");
    expect(() =>
      argsModule.parseNetworkSmokeArgs(["--data-dir", ""], options),
    ).toThrow("--data-dir requires");
  });
});
