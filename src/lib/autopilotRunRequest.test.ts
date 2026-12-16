import { describe, expect, it } from "vitest";
import {
  setAutopilotRunFields,
  setAutopilotSourceMetadata,
  setAutopilotTimeoutSeconds,
} from "./autopilotRunRequest";

describe("setAutopilotTimeoutSeconds", () => {
  it("allows long set discovery runs without exceeding worker limits", () => {
    expect(setAutopilotTimeoutSeconds(30)).toBe(900);
    expect(setAutopilotTimeoutSeconds(120)).toBe(1800);
    expect(setAutopilotTimeoutSeconds(480)).toBe(3600);
  });
});

describe("setAutopilotSourceMetadata", () => {
  it("marks the initial run as a set autopilot run", () => {
    expect(
      setAutopilotSourceMetadata({
        runtimeMinutes: 120,
        targetCount: 160,
        targetDurationSeconds: 7200,
      }),
    ).toEqual({
      autopilot_runtime_minutes: 120,
      autopilot_target_count: 160,
      autopilot_target_duration_seconds: 7200,
      operation_scope: "set-autopilot",
      operation_title: "Set autopilot",
    });
  });
});

describe("setAutopilotRunFields", () => {
  it("builds shared curator fields for set autopilot requests", () => {
    expect(
      setAutopilotRunFields({
        runtimeMinutes: 120,
        targetCount: 160,
      }),
    ).toEqual({
      sourceMetadata: {
        autopilot_runtime_minutes: 120,
        autopilot_target_count: 160,
        autopilot_target_duration_seconds: 7200,
        operation_scope: "set-autopilot",
        operation_title: "Set autopilot",
      },
      timeoutSeconds: 1800,
    });
  });
});
