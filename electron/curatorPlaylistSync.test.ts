import { describe, expect, it } from "vitest";
import {
  curatorCompletionSyncOptions,
  curatorRunChangedLibrary,
  initialSetAutopilotWorkerRequest,
  nextAutopilotCuratorRequest,
} from "./curatorPlaylistSync";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import {
  createInitialPlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";

describe("curatorCompletionSyncOptions", () => {
  it("fills the playlist to the requested autopilot target", () => {
    expect(
      curatorCompletionSyncOptions({
        targetCount: 42,
        targetDurationSeconds: 7200,
      }),
    ).toEqual({
      mode: "fill-target",
      targetCount: 42,
      targetDurationSeconds: 7200,
    });
  });

  it("keeps generic manual discovery as append-new without a target", () => {
    expect(curatorCompletionSyncOptions({})).toEqual({ mode: "append-new" });
  });

  it("derives target clips from duration when no explicit target is supplied", () => {
    expect(
      curatorCompletionSyncOptions({
        targetDurationSeconds: 7200,
      }),
    ).toEqual({
      mode: "fill-target",
      targetCount: 160,
      targetDurationSeconds: 7200,
    });
  });

  it("uses the requested set duration while syncing long set autopilot runs", () => {
    expect(
      curatorCompletionSyncOptions({
        sourceMetadata: { operation_scope: "set-autopilot" },
        targetCount: 160,
        targetDurationSeconds: 7200,
      }),
    ).toEqual({
      mode: "fill-target",
      targetCount: 160,
      targetDurationSeconds: 7200,
    });
  });

  it("keeps track pregeneration scoped to current-context clips", () => {
    expect(
      curatorCompletionSyncOptions({
        sourceMetadata: { operation_scope: "track-pregeneration" },
        targetCount: 80,
      }),
    ).toEqual({ mode: "append-context", targetCount: 3 });
  });
});

describe("curatorRunChangedLibrary", () => {
  it("skips library synchronization for an explicit empty ready set", () => {
    expect(
      curatorRunChangedLibrary(completedRun({ ready_asset_ids: [] })),
    ).toBe(false);
  });

  it("synchronizes when a worker delivered a ready asset", () => {
    expect(
      curatorRunChangedLibrary(
        completedRun({ ready_asset_ids: ["asset_new"] }),
      ),
    ).toBe(true);
  });

  it("keeps synchronization enabled for legacy summaries", () => {
    expect(curatorRunChangedLibrary(completedRun())).toBe(true);
  });
});

describe("nextAutopilotCuratorRequest", () => {
  it("sizes an initial resumed set run to the missing duration", () => {
    const request: CuratorRunRequest = {
      maxDownloads: 12,
      minDurationSeconds: 30,
      sourceMetadata: { operation_scope: "set-autopilot" },
      targetCount: 160,
      targetDurationSeconds: 180,
    };
    const prepared = initialSetAutopilotWorkerRequest(
      stateWithClips([testClip("existing-a", 45), testClip("existing-b", 45)]),
      request,
    );

    expect(prepared).toMatchObject({
      targetCount: 2,
      targetDurationSeconds: 180,
    });
    expect(prepared.sourceMetadata).toMatchObject({
      autopilot_batch_target_count: 2,
      autopilot_current_duration_seconds: 90,
      autopilot_missing_duration_seconds: 90,
      autopilot_original_target_count: 160,
      excluded_asset_ids: ["existing-a", "existing-b"],
      operation_scope: "set-autopilot",
    });
  });

  it("leaves non-set curator requests unchanged", () => {
    const request: CuratorRunRequest = {
      targetCount: 160,
      targetDurationSeconds: 7200,
    };

    expect(initialSetAutopilotWorkerRequest(stateWithClips([]), request)).toBe(
      request,
    );
  });

  it("continues set discovery when clip count is met but duration is missing", () => {
    const request: CuratorRunRequest = {
      maxDownloads: 20,
      providers: ["youtube"],
      style: "club crowd",
      targetCount: 2,
      targetDurationSeconds: 120,
    };
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 24), testClip("short-b", 24)]),
      request,
      completedRun(),
    );

    expect(next).toMatchObject({
      maxDownloads: 12,
      providers: ["youtube"],
      targetCount: 2,
      targetDurationSeconds: 120,
    });
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_base_style: "club crowd",
      autopilot_continuation_attempt: 1,
      autopilot_current_duration_seconds: 48,
      autopilot_max_continuation_attempts: 3,
      autopilot_missing_duration_seconds: 72,
      autopilot_stalled_attempts: 1,
      operation_scope: "set-autopilot-continuation",
      parent_curator_run_id: "curator_done",
    });
    expect(next?.sourceMetadata?.excluded_asset_ids).toEqual([
      "short-a",
      "short-b",
    ]);
    expect(next?.timeoutSeconds).toBe(900);
  });

  it("keeps long set autopilot running beyond three refill attempts", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: { autopilot_continuation_attempt: 3 },
        targetCount: 160,
        targetDurationSeconds: 7200,
        timeoutSeconds: 1200,
      },
      completedRun(),
    );

    expect(next).toMatchObject({
      maxDownloads: 32,
      maxDurationSeconds: 900,
      minDurationSeconds: undefined,
      perQueryLimit: 80,
      targetCount: 32,
      targetDurationSeconds: 7200,
      timeoutSeconds: 1200,
    });
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 4,
      autopilot_current_duration_seconds: 45,
      autopilot_batch_target_count: 32,
      autopilot_max_continuation_attempts: 120,
      autopilot_missing_duration_seconds: 7155,
      autopilot_original_target_count: 160,
      autopilot_query_limit: 4,
      operation_scope: "set-autopilot-continuation",
    });
    expect(next?.style).toContain("dancer");
  });

  it("sizes a continuation batch from the missing set duration", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips(
        Array.from({ length: 127 }, (_, index) =>
          testClip(`unique-${index}`, 45),
        ),
      ),
      {
        providers: ["youtube", "pexels", "pixabay"],
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toMatchObject({
      maxDownloads: 24,
      targetCount: 24,
      targetDurationSeconds: 7200,
      timeoutSeconds: 3600,
    });
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_batch_target_count: 24,
      autopilot_current_duration_seconds: 5715,
      autopilot_missing_duration_seconds: 1485,
      autopilot_original_target_count: 160,
      autopilot_provider_download_limits: { youtube: 8 },
      autopilot_provider_max_duration_seconds: { youtube: 180 },
    });
  });

  it("demotes YouTube continuations after a bot-gate download error", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        providers: ["local-folder", "youtube", "pexels", "pixabay"],
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun({
        provider_errors: {
          "youtube:N6tXckDNgf0":
            "ERROR: Sign in to confirm you’re not a bot. " +
            "Use --cookies-from-browser.",
        },
      }),
    );

    expect(next?.providers).toEqual(["local-folder", "pexels", "pixabay"]);
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_provider_blocked_ids: ["youtube"],
    });
  });

  it("demotes unavailable stock providers after hard credential gates", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        providers: ["local-folder", "youtube", "pexels", "pixabay"],
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun({
        provider_errors: {
          pexels: "PEXELS_API_KEY is not configured.",
          pixabay: "HTTP Error 429: Too Many Requests",
        },
      }),
    );

    expect(next?.providers).toEqual(["local-folder", "youtube"]);
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_provider_blocked_ids: ["pexels", "pixabay"],
    });
  });

  it("keeps providers after soft run errors that may recover", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        providers: ["youtube", "pexels", "pixabay"],
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun({
        provider_errors: {
          pexels: "Pexels video does not contain a usable mp4 file.",
        },
      }),
    );

    expect(next?.providers).toEqual(["youtube", "pexels", "pixabay"]);
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_provider_blocked_ids: [],
    });
  });

  it("keeps the original set target across batch continuations", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips(
        Array.from({ length: 150 }, (_, index) =>
          testClip(`unique-${index}`, 45),
        ),
      ),
      {
        sourceMetadata: {
          autopilot_continuation_attempt: 2,
          autopilot_original_target_count: 160,
        },
        targetCount: 24,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toMatchObject({
      maxDownloads: 32,
      targetCount: 10,
      targetDurationSeconds: 7200,
    });
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_batch_target_count: 10,
      autopilot_missing_duration_seconds: 450,
      autopilot_original_target_count: 160,
    });
  });

  it("widens stock searches while keeping YouTube provider limits", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        maxDurationSeconds: 420,
        minDurationSeconds: 45,
        perQueryLimit: 6,
        providers: ["youtube", "pexels", "pixabay"],
        sourceMetadata: { autopilot_continuation_attempt: 1 },
        style: "open real dance floor crowd party dancer footage",
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toMatchObject({
      maxDownloads: 24,
      maxDurationSeconds: 900,
      minDurationSeconds: 12,
      perQueryLimit: 80,
      style: expect.stringContaining("rave"),
    });
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_provider_download_limits: { youtube: 8 },
      autopilot_provider_max_duration_seconds: { youtube: 180 },
    });
  });

  it("keeps the conservative global cap for YouTube-only long sets", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        maxDownloads: 32,
        maxDurationSeconds: 420,
        providers: ["youtube"],
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toMatchObject({
      maxDownloads: 8,
      maxDurationSeconds: 180,
      targetCount: 8,
    });
  });

  it("relaxes stock clip duration in the final set minutes", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips(
        Array.from({ length: 158 }, (_, index) =>
          testClip(`unique-${index}`, 45),
        ),
      ),
      {
        minDurationSeconds: 10,
        providers: ["pexels", "pixabay"],
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toMatchObject({
      minDurationSeconds: 8,
      targetCount: 2,
    });
    expect(next?.sourceMetadata).toMatchObject({
      autopilot_missing_duration_seconds: 90,
    });
  });

  it("keeps calm set continuations out of party-specific expansions", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        providers: ["pexels", "pixabay"],
        style: "yoga ambient nature",
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.style).toContain("ambient");
    expect(next?.style).not.toContain("rave");
  });

  it("does not accumulate continuation style expansions", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        minDurationSeconds: 45,
        providers: ["youtube", "pexels", "pixabay"],
        sourceMetadata: {
          autopilot_base_style: "open crowd dancer footage",
          autopilot_continuation_attempt: 2,
        },
        style:
          "open crowd dancer footage,dancer,footage,crowd,night,urban," +
          "dancer,footage,house,rave,sweaty",
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.style).toBe(
      "footage,crowd,industrial,urban,retro,open crowd dancer footage",
    );
  });

  it("rotates into wider nightlife searches on late long-set attempts", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        providers: ["youtube", "pexels", "pixabay"],
        sourceMetadata: {
          autopilot_base_style: "techno crowd dancer footage",
          autopilot_continuation_attempt: 10,
        },
        style: "techno crowd dancer footage",
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.style).toBe(
      "lastmile,nightlife,footage,broll,crowd,dancer," +
        "techno crowd dancer footage",
    );
  });

  it("keeps last-mile search active after the rotation wraps", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 900)]),
      {
        providers: ["youtube", "pexels", "pixabay"],
        sourceMetadata: {
          autopilot_base_style: "techno crowd dancer footage",
          autopilot_continuation_attempt: 18,
        },
        style: "techno crowd dancer footage",
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.style).toBe(
      "lastmile,crowd,footage,rave,euphoric,festival," +
        "techno crowd dancer footage",
    );
  });

  it("stops when the playlist already covers the requested set duration", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("long-a", 90), testClip("long-b", 90)]),
      { targetCount: 2, targetDurationSeconds: 90 },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("stops when duration is covered even if the planning count is not met", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("long-a", 90), testClip("long-b", 90)]),
      { targetCount: 160, targetDurationSeconds: 90 },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("keeps long set continuations running until duration is fully covered", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips(
        Array.from({ length: 160 }, (_, index) =>
          testClip(`near-target-${index}`, 44.58),
        ),
      ),
      {
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_missing_duration_seconds: 68,
      operation_scope: "set-autopilot-continuation",
    });
  });

  it("keeps long set continuations running within the bounded stall budget", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        minDurationSeconds: 45,
        providers: ["youtube", "pexels", "pixabay"],
        sourceMetadata: {
          autopilot_continuation_attempt: 8,
          autopilot_stalled_attempts: 5,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 9,
      autopilot_max_stalled_attempts: 20,
      autopilot_stock_page: 2,
      autopilot_stalled_attempts: 6,
    });
    expect(next?.minDurationSeconds).toBe(10);
  });

  it("advances stock pages after each complete long-set query window", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        providers: ["pexels", "pixabay"],
        sourceMetadata: { autopilot_continuation_attempt: 27 },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 28,
      autopilot_query_limit: 4,
      autopilot_stock_page: 6,
    });
  });

  it("stops long sets after the bounded stalled discovery budget", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: false,
          autopilot_continuation_attempt: 12,
          autopilot_stalled_attempts: 20,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("marks final-mile source exhaustion after repeated stalled runs", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips(
        Array.from({ length: 149 }, (_, index) =>
          testClip(`near-filled-${index}`, 45),
        ),
      ),
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: false,
          autopilot_continuation_attempt: 19,
          autopilot_stalled_attempts: 19,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_block_reason: "source-exhausted",
      autopilot_continuation_attempt: 20,
      autopilot_max_stalled_attempts: 20,
      autopilot_missing_duration_seconds: 495,
      autopilot_stalled_attempts: 20,
    });
  });

  it("stops final-mile source exhaustion after the marked attempt", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips(
        Array.from({ length: 149 }, (_, index) =>
          testClip(`near-filled-${index}`, 20),
        ),
      ),
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: false,
          autopilot_block_reason: "source-exhausted",
          autopilot_continuation_attempt: 20,
          autopilot_stalled_attempts: 20,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("does not resume source exhaustion because of rounding progress", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("slightly-longer-after-reload", 128.9)]),
      {
        sourceMetadata: {
          autopilot_block_reason: "source-exhausted",
          autopilot_continuation_attempt: 41,
          autopilot_current_duration_seconds: 128,
          autopilot_stalled_attempts: 8,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("stops stalled long sets even when the AI refill flag remains enabled", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: true,
          autopilot_continuation_attempt: 11,
          autopilot_current_duration_seconds: 654,
          autopilot_stalled_attempts: 20,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("stops stalled long sets when AI refill is spend-cap blocked", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_ai_refill_enabled: true,
          autopilot_block_reason: "ai-spend-cap",
          autopilot_continuation_attempt: 11,
          autopilot_current_duration_seconds: 654,
          autopilot_stalled_attempts: 20,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("stops long set continuations at the absolute attempt budget", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_continuation_attempt: 120,
          autopilot_stalled_attempts: 119,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("honors an explicit continuation budget for a long set", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_continuation_attempt: 12,
          autopilot_max_continuation_attempts: 12,
        },
        targetCount: 240,
        targetDurationSeconds: 10800,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("resets stalled continuation count after a refill delivered assets", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654), testClip("asset-new", 45)]),
      {
        sourceMetadata: {
          autopilot_continuation_attempt: 8,
          autopilot_current_duration_seconds: 45,
          autopilot_stalled_attempts: 5,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      {
        ...completedRun(),
        summary: { ready_asset_ids: ["asset_new"] },
      },
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 9,
      autopilot_stalled_attempts: 0,
    });
  });

  it("treats reused ready assets without duration growth as stalled", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_continuation_attempt: 8,
          autopilot_current_duration_seconds: 654,
          autopilot_stalled_attempts: 3,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      {
        ...completedRun(),
        summary: { ready_asset_ids: ["asset_reused"] },
      },
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 9,
      autopilot_stalled_attempts: 4,
    });
  });

  it("does not treat fallback-ready assets as new duration progress", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 654)]),
      {
        sourceMetadata: {
          autopilot_continuation_attempt: 1,
          autopilot_current_duration_seconds: 654,
          autopilot_stalled_attempts: 1,
        },
        targetCount: 160,
        targetDurationSeconds: 7200,
      },
      {
        ...completedRun(),
        summary: {
          candidate_status_counts: { "fallback-ready": 1 },
          ready_asset_ids: ["asset_reused"],
        },
      },
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 2,
      autopilot_stalled_attempts: 2,
    });
  });

  it("does not continue forever after repeated underfilled runs", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 8)]),
      {
        sourceMetadata: { autopilot_continuation_attempt: 3 },
        targetCount: 2,
        targetDurationSeconds: 120,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });

  it("does not turn track pregeneration into set continuation", () => {
    const next = nextAutopilotCuratorRequest(
      stateWithClips([testClip("short-a", 8)]),
      {
        sourceMetadata: { operation_scope: "track-pregeneration" },
        targetCount: 2,
        targetDurationSeconds: 120,
      },
      completedRun(),
    );

    expect(next).toBeNull();
  });
});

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

function completedRun(summary?: CuratorRunStatus["summary"]): CuratorRunStatus {
  return {
    createdAt: "2026-07-06T12:00:00.000Z",
    id: "curator_done",
    providers: ["youtube"],
    ...(summary ? { summary } : {}),
    status: "completed",
    style: "club crowd",
  };
}
