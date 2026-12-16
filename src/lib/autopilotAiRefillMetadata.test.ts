import { describe, expect, it } from "vitest";
import { buildAutopilotAiRefillMetadata } from "./autopilotAiRefillMetadata";

describe("buildAutopilotAiRefillMetadata", () => {
  it("returns no metadata when AI refill is disabled", () => {
    expect(
      buildAutopilotAiRefillMetadata({
        budgetUsd: 10,
        confirmedCost: true,
        enabled: false,
        mock: false,
        presetIds: ["party"],
        seconds: 8,
      }),
    ).toEqual({});
  });

  it("does not persist mock AI as a long-running set refill source", () => {
    expect(
      buildAutopilotAiRefillMetadata({
        budgetUsd: 10,
        confirmedCost: true,
        enabled: true,
        mock: true,
        presetIds: ["party"],
        seconds: 8,
      }),
    ).toEqual({});
  });

  it("serializes budget, confirmation, presets and track context", () => {
    expect(
      buildAutopilotAiRefillMetadata({
        budgetBaselineUsd: 1.25,
        budgetUsd: 10,
        confirmedCost: true,
        enabled: true,
        mock: false,
        note: "Main theme: techno",
        notes: [{ note: "Crowd", referenceImageIds: ["ref"] }],
        presetIds: ["party", "ambient"],
        referenceImageConsentConfirmed: true,
        seconds: 8,
        trackContext: { title: "Track", providerId: "spotify" },
      }),
    ).toMatchObject({
      autopilot_ai_budget_baseline_usd: 1.25,
      autopilot_ai_budget_usd: 10,
      autopilot_ai_confirmed_cost: true,
      autopilot_ai_mock: false,
      autopilot_ai_note: "Main theme: techno",
      autopilot_ai_preset_ids: ["party", "ambient"],
      autopilot_ai_reference_image_consent_confirmed: true,
      autopilot_ai_refill_enabled: true,
      autopilot_ai_refill_min_attempt: 2,
      autopilot_ai_refill_target_count: 1,
      autopilot_ai_seconds: 8,
      autopilot_ai_track_context: { title: "Track", providerId: "spotify" },
    });
  });
});
