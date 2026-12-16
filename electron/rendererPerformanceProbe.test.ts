import fs from "node:fs";
import path from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

type ProbeModule = {
  waitForControlRendererReady: (options: {
    assertActive?: () => void;
    port: number;
    timeoutMs?: number;
  }) => Promise<unknown>;
  summarizeReactCommits: (
    value: unknown,
    measuredDurationMs?: number,
  ) => {
    bySurface: Record<string, number>;
    measuredDurationMs: number;
    ratePerSecond: number | null;
    registeredSurfaces: string[];
    total: number;
  };
  summarizeEventLoopDelay: (
    samples: unknown[],
    intervalMs?: number,
    measuredDurationMs?: number,
  ) => {
    maxDelayMs: number | null;
    over100ms: number;
    p95DelayMs: number | null;
    sampleCount: number;
  };
  summarizeLongTasks: (
    durations: unknown[],
    timeOrigin?: number,
  ) => {
    count: number;
    entriesOver100ms: Array<{
      atEpochMs: number | null;
      attribution: unknown[];
      durationMs: number;
      name: string;
      startTimeMs: number | null;
    }>;
    entriesOver100msTruncated: number;
    maxDurationMs: number;
    over100ms: number;
    totalDurationMs: number;
  };
};

let probe: ProbeModule;

beforeAll(async () => {
  // @ts-expect-error Smoke support files intentionally remain plain ESM.
  probe = await import("../scripts/renderer-performance-probe.mjs");
});

describe("renderer performance probe", () => {
  it("summarizes timer drift without inventing missing samples", () => {
    expect(probe.summarizeEventLoopDelay([], 50, 0)).toMatchObject({
      maxDelayMs: null,
      p95DelayMs: null,
      sampleCount: 0,
    });

    expect(
      probe.summarizeEventLoopDelay([...Array(18).fill(2), 80, 120], 50, 1_000),
    ).toMatchObject({
      maxDelayMs: 120,
      over100ms: 1,
      p95DelayMs: 80,
      sampleCount: 20,
    });
  });

  it("summarizes finite Chromium Long Tasks without raw page data", () => {
    expect(probe.summarizeLongTasks([55.25, 101, 220.5, NaN, -1])).toEqual({
      count: 3,
      entriesOver100ms: [
        {
          atEpochMs: null,
          attribution: [],
          durationMs: 220.5,
          name: "",
          startTimeMs: null,
        },
        {
          atEpochMs: null,
          attribution: [],
          durationMs: 101,
          name: "",
          startTimeMs: null,
        },
      ],
      entriesOver100msTruncated: 0,
      maxDurationMs: 220.5,
      over100ms: 2,
      totalDurationMs: 376.75,
    });
  });

  it("keeps bounded timing metadata for playback correlation", () => {
    expect(
      probe.summarizeLongTasks(
        [
          {
            attribution: [{ containerType: "window" }],
            duration: 125.1254,
            name: "self",
            startTime: 250.4,
          },
        ],
        1_000,
      ),
    ).toMatchObject({
      entriesOver100ms: [
        {
          atEpochMs: 1_250,
          attribution: [{ containerType: "window" }],
          durationMs: 125.125,
          name: "self",
          startTimeMs: 250.4,
        },
      ],
    });
  });

  it("summarizes registered React commit surfaces and their measured rate", () => {
    expect(
      probe.summarizeReactCommits(
        {
          bySurface: {
            "control-live-runtime": 110,
            "control-shell": 12,
            invalid: Number.NaN,
          },
          registeredSurfaces: [
            "control-shell",
            "control-live-runtime",
            "control-shell",
          ],
          total: 122,
        },
        10_000,
      ),
    ).toEqual({
      bySurface: {
        "control-live-runtime": 110,
        "control-shell": 12,
      },
      measuredDurationMs: 10_000,
      ratePerSecond: 12.2,
      registeredSurfaces: ["control-live-runtime", "control-shell"],
      total: 122,
    });
  });

  it("observes only tasks created after the playback probe starts", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../scripts/renderer-performance-probe.mjs"),
      "utf8",
    );

    expect(source).toContain("buffered: false");
    expect(source).not.toContain("buffered: true");
    expect(source).toContain("waitForControlRendererReady");
    expect(source).toContain("bridgeReady");
    expect(source).toContain("documentReady");
    expect(source).toContain("rootReady");
    expect(source).toContain("assertActive");
    expect(source).toContain("deadline - Date.now()");
    expect(source).toContain("control performance probe did not start");
  });
});
