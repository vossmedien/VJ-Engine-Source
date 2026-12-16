import { describe, expect, it } from "vitest";
import { normalizePreparationConfig } from "./eventSetPreparationModels";

describe("normalizePreparationConfig", () => {
  it("normalizes legacy percentage quality scores to worker ratios", () => {
    expect(
      normalizePreparationConfig({ discoveryMinQualityScore: 60 })
        .discoveryMinQualityScore,
    ).toBe(0.6);
  });

  it("retains ratio quality scores and clamps invalid ranges", () => {
    expect(
      normalizePreparationConfig({ discoveryMinQualityScore: 0.7 })
        .discoveryMinQualityScore,
    ).toBe(0.7);
    expect(
      normalizePreparationConfig({ discoveryMinQualityScore: 140 })
        .discoveryMinQualityScore,
    ).toBe(1);
    expect(
      normalizePreparationConfig({ discoveryMinQualityScore: -2 })
        .discoveryMinQualityScore,
    ).toBe(0);
  });
});
