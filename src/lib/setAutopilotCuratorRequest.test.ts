import { describe, expect, it } from "vitest";
import { buildSetAutopilotCuratorRequest } from "./setAutopilotCuratorRequest";

describe("buildSetAutopilotCuratorRequest", () => {
  it("builds a set autopilot curator request without AI refill metadata", () => {
    const request = buildSetAutopilotCuratorRequest({
      aiActive: false,
      aiBudgetBaselineUsd: 0,
      aiBudgetUsd: 10,
      aiConfirmedCost: false,
      aiMock: false,
      aiPresetIds: [],
      aiSeconds: 8,
      bpm: null,
      maxDownloads: 3,
      maxDurationSeconds: 420,
      minDurationSeconds: 45,
      minQualityScore: 0.35,
      providers: ["youtube"],
      rejectTags: ["static"],
      runtimeMinutes: 120,
      searchStyle: "techno crowd",
      songContext: { enabled: false, summary: "" },
      style: "techno",
      targetCount: 160,
      themes: ["crowd"],
      themeReferenceIds: [[]],
    });

    expect(request).toMatchObject({
      maxDownloads: 3,
      providers: ["youtube"],
      sourceMetadata: {
        autopilot_runtime_minutes: 120,
        autopilot_target_count: 160,
        autopilot_target_duration_seconds: 7200,
        operation_scope: "set-autopilot",
      },
      style: "techno crowd",
      targetDurationSeconds: 7200,
    });
    expect(request.sourceMetadata).not.toHaveProperty(
      "autopilot_ai_refill_enabled",
    );
  });

  it("adds budget, prompts and track context for AI refill", () => {
    const request = buildSetAutopilotCuratorRequest({
      aiActive: true,
      aiBudgetBaselineUsd: 1.5,
      aiBudgetUsd: 10,
      aiConfirmedCost: true,
      aiMock: false,
      aiPresetIds: ["party", "ambient"],
      aiSeconds: 8,
      bpm: 128,
      maxDownloads: 4,
      maxDurationSeconds: 420,
      minDurationSeconds: 45,
      minQualityScore: 0.35,
      providers: ["youtube", "pexels"],
      rejectTags: ["static"],
      runtimeMinutes: 90,
      searchStyle: "hip hop crowd",
      songContext: {
        enabled: true,
        source: "track",
        summary: "street energy",
        title: "Drama Track",
      },
      style: "hip hop",
      targetCount: 120,
      themes: ["red ball", "friend portrait"],
      themeReferenceIds: [["ref-red"], ["ref-friend"]],
    });

    expect(request.sourceMetadata).toMatchObject({
      autopilot_ai_budget_baseline_usd: 1.5,
      autopilot_ai_budget_usd: 10,
      autopilot_ai_confirmed_cost: true,
      autopilot_ai_note:
        "Main theme: hip hop. Specific motifs: red ball | friend portrait",
      autopilot_ai_notes: [
        {
          note: "Main theme: hip hop. Specific motif: red ball",
          referenceImageIds: ["ref-red"],
        },
        {
          note: "Main theme: hip hop. Specific motif: friend portrait",
          referenceImageIds: ["ref-friend"],
        },
      ],
      autopilot_ai_preset_ids: ["party", "ambient"],
      autopilot_ai_reference_image_consent_confirmed: true,
      autopilot_ai_refill_enabled: true,
      autopilot_ai_seconds: 8,
      autopilot_ai_track_context: {
        bpm: 128,
        genre: "hip hop",
        lyricsSummary: "street energy",
        title: "Drama Track",
      },
    });
  });

  it("keeps mock AI out of the persistent set refill metadata", () => {
    const request = buildSetAutopilotCuratorRequest({
      aiActive: true,
      aiBudgetBaselineUsd: 0,
      aiBudgetUsd: 10,
      aiConfirmedCost: true,
      aiMock: true,
      aiPresetIds: ["party"],
      aiSeconds: 8,
      bpm: 128,
      maxDownloads: 4,
      maxDurationSeconds: 420,
      minDurationSeconds: 45,
      minQualityScore: 0.35,
      providers: ["youtube"],
      rejectTags: ["static"],
      runtimeMinutes: 120,
      searchStyle: "techno crowd",
      songContext: { enabled: false, summary: "" },
      style: "techno",
      targetCount: 160,
      themes: ["crowd"],
      themeReferenceIds: [[]],
    });

    expect(request.sourceMetadata).not.toHaveProperty(
      "autopilot_ai_refill_enabled",
    );
    expect(request.sourceMetadata).not.toHaveProperty("autopilot_ai_mock");
  });
});
