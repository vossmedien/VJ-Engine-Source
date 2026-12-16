import { describe, expect, it } from "vitest";
import { summarizeJointRun } from "./network-smoke-joint.mjs";
import { summarizeRuns } from "./network-smoke-run-summary.mjs";

describe("summarizeJointRun", () => {
  it("preserves compact candidate diagnostics for long network runs", () => {
    expect(
      summarizeJointRun({
        id: "curator_attempt_8",
        operationAttempt: 8,
        operationStalledAttempts: 2,
        providers: ["youtube", "pexels", "pixabay"],
        status: "completed",
        summary: {
          candidate_status_counts: {
            "duration-filtered": 11,
            ready: 3,
          },
          candidates_seen: 80,
          candidates_selected: 14,
          downloads_attempted: 8,
          ready_asset_ids: ["asset-a", "asset-b", "asset-c"],
        },
      }),
    ).toEqual({
      attempt: 8,
      batchTargetCount: null,
      blockReason: null,
      candidateStatusCounts: {
        "duration-filtered": 11,
        ready: 3,
      },
      candidatesSeen: 80,
      candidatesSelected: 14,
      downloadsAttempted: 8,
      id: "curator_attempt_8",
      missingDurationSeconds: null,
      providers: ["youtube", "pexels", "pixabay"],
      readyAssetCount: 3,
      stalledAttempts: 2,
      status: "completed",
    });
  });

  it("handles serialized or incomplete worker summaries", () => {
    expect(
      summarizeJointRun({
        id: "curator_empty",
        status: "cancelled",
        summary: JSON.stringify({ candidate_status_counts: { error: "2" } }),
      }),
    ).toMatchObject({
      candidateStatusCounts: { error: 2 },
      candidatesSeen: 0,
      downloadsAttempted: 0,
      readyAssetCount: 0,
    });
  });
});

describe("summarizeRuns", () => {
  it("includes candidate diagnostics in preserved failure reports", () => {
    expect(
      summarizeRuns([
        {
          id: "curator_failed",
          operationAttempt: 9,
          providers: ["pexels", "pixabay"],
          status: "error",
          error: "worker failed",
          summary: {
            candidate_status_counts: { "off-topic": 17 },
            candidates_seen: 17,
            provider_errors: { pexels: "temporary failure" },
          },
        },
      ])[0],
    ).toMatchObject({
      attempt: 9,
      candidateStatusCounts: { "off-topic": 17 },
      candidatesSeen: 17,
      providerErrors: {
        curator_failed: "worker failed",
        pexels: "temporary failure",
      },
    });
  });
});
