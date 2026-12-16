import { describe, expect, it } from "vitest";
import { shouldStartAutopilotDiscovery } from "./autopilotRunLogic";

describe("autopilot run logic", () => {
  it("does not start discovery when the source mix is AI-only", () => {
    expect(shouldStartAutopilotDiscovery([])).toBe(false);
  });

  it("starts discovery only when at least one video provider is selected", () => {
    expect(shouldStartAutopilotDiscovery(["youtube"])).toBe(true);
  });
});
