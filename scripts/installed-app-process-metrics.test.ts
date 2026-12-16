import { describe, expect, it } from "vitest";
import {
  evaluateInstalledAppIdleCpu,
  evaluateInstalledAppSampleCapacity,
  summarizeInstalledAppProcessSamples,
} from "./installed-app-process-metrics.mjs";

describe("installed app process metrics", () => {
  it("summarizes CPU, RSS, process count and RSS slope", () => {
    expect(
      summarizeInstalledAppProcessSamples([
        { cpuPercent: 1, elapsedMs: 0, processCount: 4, rssMb: 200 },
        { cpuPercent: 3, elapsedMs: 30_000, processCount: 5, rssMb: 203 },
        { cpuPercent: 2, elapsedMs: 60_000, processCount: 4, rssMb: 204 },
      ]),
    ).toEqual({
      cpuPercent: { average: 2, max: 3, min: 1, p95: 3 },
      processCount: { average: 4.33, max: 5, min: 4, p95: 5 },
      rssMb: {
        average: 202.33,
        growthMb: 4,
        growthMbPerMinute: 4,
        max: 204,
        min: 200,
        p95: 204,
      },
    });
  });

  it("rejects incomplete sample sets", () => {
    expect(() =>
      summarizeInstalledAppProcessSamples([
        { cpuPercent: 1, elapsedMs: 0, processCount: 4, rssMb: 200 },
      ]),
    ).toThrow("need_two_samples");
  });

  it("rejects non-finite measurements", () => {
    expect(() =>
      summarizeInstalledAppProcessSamples([
        { cpuPercent: 1, elapsedMs: 0, processCount: 4, rssMb: 200 },
        {
          cpuPercent: Number.NaN,
          elapsedMs: 1_000,
          processCount: 4,
          rssMb: 200,
        },
      ]),
    ).toThrow("non_finite_sample");
  });

  it("rejects foreign saturation and requires measured runtime CPU", () => {
    const samples = [
      { hostCpuPercent: 90, foreignBusy: false },
      { hostCpuPercent: 50, foreignBusy: false },
    ];
    expect(evaluateInstalledAppSampleCapacity(samples).passed).toBe(true);
    expect(
      evaluateInstalledAppSampleCapacity([
        ...samples,
        { hostCpuPercent: 90, foreignBusy: true },
      ]).passed,
    ).toBe(false);
    expect(
      evaluateInstalledAppSampleCapacity([{ hostCpuPercent: 50 }]).passed,
    ).toBe(false);
    expect(() =>
      evaluateInstalledAppSampleCapacity([
        { hostCpuPercent: Number.NaN, foreignBusy: false },
      ]),
    ).toThrow("non_finite_sample");
  });

  it("enforces the installed idle CPU target at three percent", () => {
    expect(evaluateInstalledAppIdleCpu({ cpuPercent: { average: 3 } })).toEqual(
      {
        averageCpuPercent: 3,
        maxAverageCpuPercent: 3,
        passed: true,
      },
    );
    expect(
      evaluateInstalledAppIdleCpu({ cpuPercent: { average: 3.01 } }).passed,
    ).toBe(false);
    expect(evaluateInstalledAppIdleCpu(null).passed).toBe(false);
  });
});
