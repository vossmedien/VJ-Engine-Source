import { describe, expect, it } from "vitest";
import { computeAutopilotPlan } from "./autopilotPlan";

describe("computeAutopilotPlan", () => {
  it("derives target clips and download budget from runtime", () => {
    const plan = computeAutopilotPlan({
      runtimeMinutes: 120,
      minDurationSeconds: 45,
      maxDurationSeconds: 420,
    });

    expect(plan.estimatedClipSeconds).toBe(45);
    expect(plan.targetCount).toBe(160);
    expect(plan.bufferCount).toBe(40);
    expect(plan.maxDownloads).toBe(200);
  });

  it("uses the configured duration range for short clips", () => {
    const plan = computeAutopilotPlan({
      runtimeMinutes: 30,
      minDurationSeconds: 45,
      maxDurationSeconds: 90,
    });

    expect(plan.estimatedClipSeconds).toBe(45);
    expect(plan.targetCount).toBe(40);
    expect(plan.bufferCount).toBe(10);
    expect(plan.maxDownloads).toBe(50);
  });

  it("keeps invalid ranges bounded", () => {
    const plan = computeAutopilotPlan({
      runtimeMinutes: 999,
      minDurationSeconds: 500,
      maxDurationSeconds: 120,
    });

    expect(plan.estimatedClipSeconds).toBe(500);
    expect(plan.targetCount).toBe(58);
    expect(plan.bufferCount).toBe(15);
    expect(plan.maxDownloads).toBe(73);
  });
});
