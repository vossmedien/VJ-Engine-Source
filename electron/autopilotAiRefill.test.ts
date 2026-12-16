import { describe, expect, it } from "vitest";
import { summarizeAiVideoBudget } from "./aiVideoBudget";
import { autopilotAiRefillRequest } from "./autopilotAiRefill";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import {
  createInitialPlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";

describe("autopilotAiRefillRequest", () => {
  it("starts a paid AI refill after a stalled confirmed continuation", () => {
    const request = setAutopilotRequest({
      autopilot_ai_budget_usd: 5,
      autopilot_ai_confirmed_cost: true,
      autopilot_ai_note: "Main theme: techno",
      autopilot_ai_preset_ids: ["party", "techno"],
      autopilot_ai_seconds: 8,
      autopilot_continuation_attempt: 2,
      autopilot_current_duration_seconds: 45,
    });
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request,
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toMatchObject({
      confirmedCost: true,
      mock: false,
      note: "Main theme: techno",
      playNext: true,
      presetIds: ["party", "techno"],
      seconds: 10,
      targetCount: 3,
    });
  });

  it("carries reference image consent into continuation refills", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_ai_notes: [
          { note: "Main theme: club", referenceImageIds: ["airef_friend"] },
        ],
        autopilot_ai_reference_image_consent_confirmed: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toMatchObject({
      referenceImageConsentConfirmed: true,
    });
  });

  it("does not refill when AI was not enabled on the set run", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toBeNull();
  });

  it("does not refill while another event run is active", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: true,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toBeNull();
  });

  it("refills set autopilot with mock AI clips without a paid provider", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: false,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_ai_mock: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toMatchObject({
      confirmedCost: true,
      mock: true,
      targetCount: 3,
    });
  });

  it("keeps explicit mock refill mode even when a paid provider is available", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_ai_mock: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toMatchObject({
      confirmedCost: true,
      mock: true,
      targetCount: 3,
    });
  });

  it("refills when a ready asset did not increase playlist duration", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({
        candidate_status_counts: { ready: 1 },
        ready_asset_ids: ["asset-new"],
      }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toMatchObject({
      confirmedCost: true,
      targetCount: 3,
    });
  });

  it("does not refill when discovery increased playlist duration", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({
        candidate_status_counts: { ready: 1 },
        ready_asset_ids: ["asset-new"],
      }),
      state: stateWithClips([
        testClip("clip-a", 600),
        testClip("asset-new", 45),
      ]),
    });

    expect(refill).toBeNull();
  });

  it("periodically refills while a long set still has a large duration gap", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 6,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({
        candidate_status_counts: { ready: 1 },
        ready_asset_ids: ["asset-new"],
      }),
      state: stateWithClips([
        testClip("clip-a", 600),
        testClip("asset-new", 120),
      ]),
    });

    expect(refill).toMatchObject({
      confirmedCost: true,
      targetCount: 3,
    });
  });

  it("does not periodically refill on every successful continuation", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 5,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({
        candidate_status_counts: { ready: 1 },
        ready_asset_ids: ["asset-new"],
      }),
      state: stateWithClips([
        testClip("clip-a", 600),
        testClip("asset-new", 120),
      ]),
    });

    expect(refill).toBeNull();
  });

  it("refills when discovery only returned an existing fallback asset", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 5,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({
        candidate_status_counts: { "fallback-ready": 1 },
        ready_asset_ids: ["asset_reused"],
      }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toMatchObject({
      confirmedCost: true,
      targetCount: 3,
    });
  });

  it("honors the local AI budget before starting paid refill jobs", () => {
    const refill = autopilotAiRefillRequest({
      budget: summarizeAiVideoBudget([]),
      hasActiveEventRun: false,
      paidProviderAvailable: true,
      request: setAutopilotRequest({
        autopilot_ai_budget_usd: 0.25,
        autopilot_ai_confirmed_cost: true,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 45,
      }),
      run: completedRun({ ready_asset_ids: [] }),
      state: stateWithClips([testClip("clip-a", 600)]),
    });

    expect(refill).toBeNull();
  });
});

function setAutopilotRequest(
  metadata: Record<string, unknown>,
): CuratorRunRequest {
  return {
    sourceMetadata: {
      autopilot_ai_refill_enabled: Boolean(
        metadata.autopilot_ai_budget_usd ||
        metadata.autopilot_ai_confirmed_cost,
      ),
      operation_scope: "set-autopilot-continuation",
      ...metadata,
    },
    targetCount: 160,
    targetDurationSeconds: 7200,
  };
}

function completedRun(summary: Record<string, unknown>): CuratorRunStatus {
  return {
    createdAt: "2026-07-06T12:00:00.000Z",
    id: "curator_done",
    providers: ["youtube"],
    status: "completed",
    style: "techno",
    summary,
  };
}

function stateWithClips(clips: MediaClip[]): PlayerState {
  return createInitialPlayerState(clips);
}

function testClip(id: string, durationSeconds: number): MediaClip {
  return {
    assetId: id,
    durationSeconds,
    id,
    providerId: "youtube",
    source: "provider",
    src: `media://${id}`,
    title: id,
  };
}
