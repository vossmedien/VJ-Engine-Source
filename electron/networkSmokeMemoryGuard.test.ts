import { beforeAll, describe, expect, it } from "vitest";

type MemoryLimits = {
  maxRendererRssMb: number;
  maxRssMb: number;
};

type MemoryProcess = {
  kind: string;
  pid: number;
  ppid: number;
  rssMb: number;
};

type MemorySample = {
  atMs: number;
  breakdown: Record<string, number>;
  processes: MemoryProcess[];
  rendererRssMb: number;
  rssMb: number;
};

type MemoryHelpers = {
  recordMemorySample: (
    samples: MemorySample[],
    sample: MemorySample,
    limits: MemoryLimits,
  ) => MemorySample;
  summarizeMemory: (
    samples: MemorySample[],
    limits: MemoryLimits,
  ) => Record<string, unknown>;
};

let helpers: MemoryHelpers;

beforeAll(async () => {
  // @ts-expect-error Smoke support files intentionally remain plain ESM.
  helpers = await import("../scripts/network-smoke-helpers.mjs");
});

describe("network smoke memory guard", () => {
  const limits = { maxRendererRssMb: 1536, maxRssMb: 4096 };

  it("reports classified total and renderer peaks", () => {
    const samples: MemorySample[] = [];
    helpers.recordMemorySample(samples, sample(800, 300, 400), limits);
    helpers.recordMemorySample(samples, sample(2200, 900, 1100), limits);
    helpers.recordMemorySample(samples, sample(1400, 700, 500), limits);

    expect(helpers.summarizeMemory(samples, limits)).toMatchObject({
      endRendererRssMb: 700,
      endRssMb: 1400,
      maxRendererRssMb: 1536,
      maxRssMb: 4096,
      peakBreakdown: {
        "electron-renderer": 900,
        ffmpeg: 1100,
        node: 200,
      },
      peakProcesses: expect.arrayContaining([
        expect.objectContaining({ kind: "ffmpeg", rssMb: 1100 }),
        expect.objectContaining({ kind: "electron-renderer", rssMb: 900 }),
      ]),
      peakRendererRssMb: 900,
      peakRssMb: 2200,
      sampleCount: 3,
    });
  });

  it("distinguishes renderer growth from aggregate process-tree growth", () => {
    expect(() =>
      helpers.recordMemorySample([], sample(2000, 1600, 200), limits),
    ).toThrow("renderer rss limit exceeded");

    expect(() =>
      helpers.recordMemorySample([], sample(4200, 500, 3500), limits),
    ).toThrow("process-tree rss limit exceeded");
  });

  it("retains only safe process fields in reports", () => {
    const unsafeSample = sample(800, 300, 400) as MemorySample & {
      processes: Array<MemoryProcess & { command: string }>;
    };
    unsafeSample.processes[0].command = "ffmpeg --token=do-not-report";

    const normalized = helpers.recordMemorySample([], unsafeSample, limits);

    expect(normalized.processes[0]).not.toHaveProperty("command");
    expect(JSON.stringify(normalized)).not.toContain("do-not-report");
  });
});

function sample(
  rssMb: number,
  rendererRssMb: number,
  ffmpegRssMb: number,
): MemorySample {
  const nodeRssMb = rssMb - rendererRssMb - ffmpegRssMb;

  return {
    atMs: 1,
    breakdown: {
      "electron-renderer": rendererRssMb,
      ffmpeg: ffmpegRssMb,
      node: nodeRssMb,
    },
    processes: [
      { kind: "ffmpeg", pid: 12, ppid: 10, rssMb: ffmpegRssMb },
      {
        kind: "electron-renderer",
        pid: 11,
        ppid: 10,
        rssMb: rendererRssMb,
      },
      { kind: "node", pid: 10, ppid: 1, rssMb: nodeRssMb },
    ],
    rendererRssMb,
    rssMb,
  };
}
