import { describe, expect, it } from "vitest";
import {
  annotateAutopilotAiFallback,
  normalizeAutopilotBlockReason,
} from "./autopilotContinuationBlock";

describe("annotateAutopilotAiFallback", () => {
  it("marks spend-cap blocked AI fallback for set autopilot", () => {
    const request = annotateAutopilotAiFallback(
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: true,
          operation_scope: "set-autopilot-continuation",
        },
      },
      {
        budget: { providerBlockReason: "spend-cap", remainingSessionUsd: 8 },
        hasActiveEventRun: false,
        paidProviderAvailable: false,
      },
    );

    expect(request.sourceMetadata).toMatchObject({
      autopilot_ai_refill_unavailable_reason: "ai-spend-cap",
      autopilot_block_reason: "ai-spend-cap",
    });
  });

  it("keeps AI fallback available while an event run is active", () => {
    const request = annotateAutopilotAiFallback<{
      sourceMetadata: Record<string, unknown>;
    }>(
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: true,
          operation_scope: "set-autopilot",
        },
      },
      {
        budget: { providerBlockReason: "spend-cap", remainingSessionUsd: 0 },
        hasActiveEventRun: true,
        paidProviderAvailable: false,
      },
    );

    expect(request.sourceMetadata?.autopilot_block_reason).toBeUndefined();
  });

  it("keeps mock AI fallback available without a paid provider", () => {
    const request = annotateAutopilotAiFallback<{
      sourceMetadata: Record<string, unknown>;
    }>(
      {
        sourceMetadata: {
          autopilot_ai_mock: true,
          autopilot_ai_refill_enabled: true,
          operation_scope: "set-autopilot-continuation",
        },
      },
      {
        budget: { providerBlockReason: "spend-cap", remainingSessionUsd: 0 },
        hasActiveEventRun: false,
        paidProviderAvailable: false,
      },
    );

    expect(request.sourceMetadata?.autopilot_block_reason).toBeUndefined();
  });

  it("keeps source exhaustion as a public block reason", () => {
    expect(normalizeAutopilotBlockReason("source-exhausted")).toBe(
      "source-exhausted",
    );
  });
});
