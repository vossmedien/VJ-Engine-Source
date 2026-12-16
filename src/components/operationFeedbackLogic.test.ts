import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { feedbackForCuratorRun } from "./operationFeedbackLogic";

describe("operation feedback logic", () => {
  it("uses attempted discovery downloads from worker summaries", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-1",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidates_selected: 3,
        downloads_attempted: 2,
        ready_assets: 12,
      },
    });

    expect(feedback?.detail).toBe(
      "2 Downloads, 3 Kandidaten, 12 Clips bereit.",
    );
  });

  it("explains completed discovery runs with no fresh downloads", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-empty",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidate_status_counts: {
          "already-downloaded": 1,
          "duration-filtered": 5,
          "previous-error": 4,
        },
        candidates_selected: 0,
        downloads_attempted: 0,
        ready_assets: 18,
      },
    });

    expect(feedback?.detail).toBe(
      "0 Downloads, 0 Kandidaten, 18 Clips bereit. " +
        "Details: duration-filtered 5, previous-error 4, already-downloaded 1.",
    );
  });

  it("shows clips delivered from reused ready assets", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-reused",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidate_status_counts: {
          "already-downloaded": 1,
        },
        candidates_selected: 0,
        downloads_attempted: 0,
        ready_asset_ids: ["asset-one", "asset-one", "asset-two"],
        ready_assets: 18,
      },
    });

    expect(feedback?.detail).toBe(
      "Quellen-Clips: 2. 0 Downloads, 0 Kandidaten, 18 Clips bereit. " +
        "Details: already-downloaded 1.",
    );
  });

  it("labels completed autopilot continuation feedback separately", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-refill",
      operationAttempt: 1,
      operationMaxAttempts: 3,
      operationMissingDurationSeconds: 3600,
      operationScope: "set-autopilot-continuation",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidates_selected: 3,
        downloads_attempted: 2,
        ready_assets: 12,
      },
    });

    expect(feedback).toMatchObject({
      detail:
        "Versuch 1/3 · 60 Min. fehlen noch. " +
        "2 Downloads, 3 Kandidaten, 12 Clips bereit.",
      title: de.operations.autopilotContinuationTitle,
    });
  });

  it("labels completed set autopilot feedback separately", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-set-autopilot",
      operationScope: "set-autopilot",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidates_selected: 4,
        downloads_attempted: 3,
        ready_assets: 16,
      },
    });

    expect(feedback).toMatchObject({
      detail: "3 Downloads, 4 Kandidaten, 16 Clips bereit.",
      title: de.operations.tabAutopilot,
    });
  });

  it("explains the final autopilot continuation attempt", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-refill-final",
      operationAttempt: 3,
      operationMaxAttempts: 3,
      operationMissingDurationSeconds: 1800,
      operationScope: "set-autopilot-continuation",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidates_selected: 0,
        downloads_attempted: 0,
        ready_assets: 12,
      },
    });

    expect(feedback?.detail).toBe(
      "Versuch 3/3 · 30 Min. fehlen noch. " +
        "Letzter Nachfüllversuch erreicht; prüfe die Playlist-Füllung. " +
        "0 Downloads, 0 Kandidaten, 12 Clips bereit.",
    );
  });

  it("explains stalled autopilot continuations blocked by spend cap", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-refill-blocked",
      operationAttempt: 12,
      operationBlockReason: "ai-spend-cap",
      operationMaxAttempts: 120,
      operationMaxStalledAttempts: 12,
      operationMissingDurationSeconds: 1320,
      operationScope: "set-autopilot-continuation",
      operationStalledAttempts: 12,
      providers: ["youtube", "pexels", "pixabay"],
      status: "completed",
      style: "techno",
      summary: {
        candidates_selected: 0,
        downloads_attempted: 0,
        ready_assets: 143,
      },
    });

    expect(feedback?.detail).toBe(
      "Versuch 12/120 · 22 Min. fehlen noch. " +
        "Blockiert: Google-KI hat das monatliche Spend-Cap erreicht. " +
        "0 Downloads, 0 Kandidaten, 143 Clips bereit.",
    );
  });

  it("explains stalled autopilot continuations with exhausted sources", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-refill-source-exhausted",
      operationAttempt: 8,
      operationBlockReason: "source-exhausted",
      operationMaxAttempts: 120,
      operationMaxStalledAttempts: 8,
      operationMissingDurationSeconds: 435,
      operationScope: "set-autopilot-continuation",
      operationStalledAttempts: 8,
      providers: ["youtube", "pexels", "pixabay"],
      status: "completed",
      style: "techno",
      summary: {
        candidates_selected: 0,
        downloads_attempted: 0,
        ready_assets: 149,
      },
    });

    expect(feedback?.detail).toBe(
      "Versuch 8/120 · 7.3 Min. fehlen noch. " +
        "Blockiert: Die aktiven Quellen liefern keine neuen Videos mehr. " +
        "0 Downloads, 0 Kandidaten, 149 Clips bereit.",
    );
  });

  it("adds provider errors and quality filters to discovery details", () => {
    const feedback = feedbackForCuratorRun(de, {
      createdAt: "2026-07-05T15:40:00.000Z",
      id: "curator-errors",
      providers: ["youtube"],
      status: "completed",
      style: "techno",
      summary: {
        candidate_status_counts: {
          error: 2,
          rejected: 3,
        },
        candidates_selected: 0,
        downloads_attempted: 0,
        provider_errors: {
          youtube: "network timeout while probing videos",
        },
        quality_filtered: 1,
        ready_assets: 18,
      },
    });

    expect(feedback?.detail).toBe(
      "0 Downloads, 0 Kandidaten, 18 Clips bereit. " +
        "Details: rejected 3, error 2, quality-filtered 1, " +
        "youtube: network timeout while probing videos.",
    );
  });
});
