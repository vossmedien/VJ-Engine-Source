import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CuratorRunRequest } from "./curatorJobs";
import {
  createInitialPlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";
import {
  findActiveSetAutopilotRun,
  isSetAutopilotRequest,
  shouldSyncLibraryBeforeSetAutopilotStart,
  nextSetAutopilotResumeRequest,
  recoverSetAutopilotSession,
  setAutopilotCompletionAction,
  SetAutopilotSessionStore,
  setAutopilotResumeSyncOptions,
  setAutopilotTargetReached,
} from "./setAutopilotSession";

const temporaryRoots: string[] = [];

describe("SetAutopilotSessionStore", () => {
  afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("only performs the pre-run library sync for the initial set request", () => {
    expect(shouldSyncLibraryBeforeSetAutopilotStart(setRequest())).toBe(true);
    expect(
      shouldSyncLibraryBeforeSetAutopilotStart({
        ...setRequest(),
        sourceMetadata: { operation_scope: "set-autopilot-continuation" },
      }),
    ).toBe(false);
  });

  it("persists only set-autopilot requests", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);
    const request = setRequest({
      sourceMetadata: { operation_scope: "set-autopilot" },
    });

    expect(store.save({ targetDurationSeconds: 7200 })).toBeNull();
    expect(store.load()).toBeNull();

    store.save(request, { id: "curator_start" });

    expect(store.load()).toMatchObject({
      lastRunId: "curator_start",
      request: {
        sourceMetadata: { operation_scope: "set-autopilot" },
        targetDurationSeconds: 7200,
      },
      version: 1,
    });
    expect(store.loadLastRequest()).toMatchObject({
      lastRunId: "curator_start",
      request: {
        sourceMetadata: { operation_scope: "set-autopilot" },
        targetDurationSeconds: 7200,
      },
      version: 1,
    });
  });

  it("clears only the active session when keeping recovery context", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);

    store.save(setRequest());
    store.clear();

    expect(store.load()).toBeNull();
    expect(store.loadLastRequest()).not.toBeNull();
  });

  it("clears the persisted session and recovery context", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);

    store.save(setRequest());
    store.clearAll();

    expect(store.load()).toBeNull();
    expect(store.loadLastRequest()).toBeNull();
  });

  it("recovers a missing active session while the set is underfilled", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);

    store.save(setRequest(), { id: "curator_previous" });
    store.clear();

    const recovered = recoverSetAutopilotSession(
      store,
      stateWithClips([testClip("a", 600)]),
    );

    expect(recovered).toMatchObject({
      lastRunId: "curator_previous",
      request: { targetDurationSeconds: 7200 },
      version: 1,
    });
    expect(store.load()).toMatchObject({
      lastRunId: "curator_previous",
    });
  });

  it("does not recover an already covered set", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);

    store.save(setRequest({ targetCount: 2, targetDurationSeconds: 90 }));
    store.clear();

    expect(
      recoverSetAutopilotSession(
        store,
        stateWithClips([testClip("a", 90), testClip("b", 90)]),
      ),
    ).toBeNull();
  });

  it("clears exhausted active final-mile sessions without losing the plan", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);
    const state = stateWithClips(
      Array.from({ length: 149 }, (_, index) =>
        testClip(`near-filled-${index}`, 20),
      ),
    );

    store.save(
      setRequest({
        sourceMetadata: {
          autopilot_ai_refill_enabled: false,
          autopilot_continuation_attempt: 42,
          autopilot_current_duration_seconds: 6705,
          autopilot_missing_duration_seconds: 495,
          autopilot_stalled_attempts: 42,
          operation_scope: "set-autopilot-continuation",
        },
        targetCount: 11,
      }),
    );

    expect(recoverSetAutopilotSession(store, state)).toBeNull();
    expect(store.load()).toBeNull();
    expect(store.loadLastRequest()).toMatchObject({
      request: { targetDurationSeconds: 7200 },
    });
    expect(recoverSetAutopilotSession(store, state)).toBeNull();
  });

  it("recovers a covered set plan after later playlist removals", () => {
    const root = temporaryRoot();
    const store = new SetAutopilotSessionStore(root);

    store.save(setRequest({ targetDurationSeconds: 7200 }), {
      id: "curator_covered",
    });
    store.clear();

    expect(
      recoverSetAutopilotSession(
        store,
        stateWithClips(
          Array.from({ length: 160 }, (_, index) =>
            testClip(`covered-${index}`, 45),
          ),
        ),
      ),
    ).toBeNull();

    const recovered = recoverSetAutopilotSession(
      store,
      stateWithClips(
        Array.from({ length: 120 }, (_, index) =>
          testClip(`underfilled-${index}`, 45),
        ),
      ),
    );

    expect(recovered).toMatchObject({
      lastRunId: "curator_covered",
      request: { targetDurationSeconds: 7200 },
    });
  });
});

describe("set autopilot resume helpers", () => {
  it("finds a running set so repeated starts can reuse it", () => {
    const runningSet = {
      createdAt: new Date(0).toISOString(),
      id: "curator_running_set",
      operationScope: "set-autopilot-continuation" as const,
      providers: ["pexels"],
      status: "running" as const,
      style: "party",
    };

    expect(
      findActiveSetAutopilotRun([
        { ...runningSet, id: "curator_completed", status: "completed" },
        runningSet,
      ]),
    ).toBe(runningSet);
    expect(
      findActiveSetAutopilotRun([
        {
          ...runningSet,
          operationScope: "track-pregeneration",
        },
      ]),
    ).toBeNull();
  });

  it("recognizes set autopilot scopes", () => {
    expect(isSetAutopilotRequest(setRequest())).toBe(true);
    expect(
      isSetAutopilotRequest(
        setRequest({
          sourceMetadata: { operation_scope: "set-autopilot-continuation" },
        }),
      ),
    ).toBe(true);
    expect(
      isSetAutopilotRequest(
        setRequest({
          sourceMetadata: { operation_scope: "track-pregeneration" },
        }),
      ),
    ).toBe(false);
  });

  it("detects when the set target is already covered", () => {
    expect(
      setAutopilotTargetReached(
        stateWithClips([testClip("a", 3600), testClip("b", 3600)]),
        setRequest({ targetCount: 2, targetDurationSeconds: 90 }),
      ),
    ).toBe(true);
    expect(
      setAutopilotTargetReached(
        stateWithClips([testClip("a", 600)]),
        setRequest({ targetCount: 2 }),
      ),
    ).toBe(false);
  });

  it("treats duration-covered sets as complete despite a higher plan count", () => {
    expect(
      setAutopilotTargetReached(
        stateWithClips([testClip("a", 90), testClip("b", 90)]),
        setRequest({ targetCount: 160, targetDurationSeconds: 90 }),
      ),
    ).toBe(true);
  });

  it("does not treat a nearly complete long set as covered", () => {
    expect(
      setAutopilotTargetReached(
        stateWithClips(
          Array.from({ length: 160 }, (_, index) =>
            testClip(`near-target-${index}`, 14.86),
          ),
        ),
        setRequest({ targetCount: 160, targetDurationSeconds: 7200 }),
      ),
    ).toBe(false);
  });

  it("keeps a last-minute long-set shortfall resumable", () => {
    expect(
      setAutopilotTargetReached(
        stateWithClips(
          Array.from({ length: 159 }, (_, index) =>
            testClip(`last-minute-${index}`, 15),
          ),
        ),
        setRequest({ targetCount: 160, targetDurationSeconds: 7200 }),
      ),
    ).toBe(false);
  });

  it("finishes a long set once the requested duration is covered", () => {
    expect(
      setAutopilotTargetReached(
        stateWithClips(
          Array.from({ length: 160 }, (_, index) =>
            testClip(`exact-target-${index}`, 45),
          ),
        ),
        setRequest({ targetCount: 160, targetDurationSeconds: 7200 }),
      ),
    ).toBe(true);
  });

  it("builds fill-target sync options from a saved request", () => {
    expect(setAutopilotResumeSyncOptions(setRequest())).toEqual({
      mode: "fill-target",
      targetCount: 160,
      targetDurationSeconds: 7200,
    });
  });

  it("continues an underfilled saved set after restart", () => {
    const next = nextSetAutopilotResumeRequest(
      stateWithClips([testClip("a", 600)]),
      {
        lastRunId: "curator_previous",
        request: setRequest({
          sourceMetadata: {
            autopilot_continuation_attempt: 4,
            autopilot_current_duration_seconds: 600,
            operation_scope: "set-autopilot-continuation",
          },
        }),
        updatedAt: "2026-07-07T00:00:00.000Z",
        version: 1,
      },
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 5,
      operation_scope: "set-autopilot-continuation",
      parent_curator_run_id: "curator_previous",
    });
  });

  it("does not resume a long set beyond the stall budget with AI enabled", () => {
    const next = nextSetAutopilotResumeRequest(
      stateWithClips([testClip("a", 393)]),
      {
        lastRunId: "curator_stalled",
        request: setRequest({
          sourceMetadata: {
            autopilot_ai_refill_enabled: true,
            autopilot_continuation_attempt: 20,
            autopilot_current_duration_seconds: 393,
            autopilot_stalled_attempts: 20,
            operation_scope: "set-autopilot-continuation",
          },
        }),
        updatedAt: "2026-07-07T00:00:00.000Z",
        version: 1,
      },
    );

    expect(next).toBeNull();
  });

  it("keeps resuming a stalled long set within the long-set budget", () => {
    const next = nextSetAutopilotResumeRequest(
      stateWithClips([testClip("a", 393)]),
      {
        lastRunId: "curator_stalled",
        request: setRequest({
          sourceMetadata: {
            autopilot_ai_refill_enabled: false,
            autopilot_continuation_attempt: 6,
            autopilot_current_duration_seconds: 393,
            autopilot_stalled_attempts: 6,
            operation_scope: "set-autopilot-continuation",
          },
        }),
        updatedAt: "2026-07-07T00:00:00.000Z",
        version: 1,
      },
    );

    expect(next?.sourceMetadata).toMatchObject({
      autopilot_continuation_attempt: 7,
      autopilot_max_stalled_attempts: 20,
      autopilot_stalled_attempts: 7,
      operation_scope: "set-autopilot-continuation",
      parent_curator_run_id: "curator_stalled",
    });
  });

  it("stops resuming a long set after the absolute attempt budget", () => {
    const next = nextSetAutopilotResumeRequest(
      stateWithClips([testClip("a", 393)]),
      {
        lastRunId: "curator_stalled",
        request: setRequest({
          sourceMetadata: {
            autopilot_continuation_attempt: 120,
            autopilot_current_duration_seconds: 393,
            autopilot_stalled_attempts: 119,
            operation_scope: "set-autopilot-continuation",
          },
        }),
        updatedAt: "2026-07-07T00:00:00.000Z",
        version: 1,
      },
    );

    expect(next).toBeNull();
  });

  it("keeps an underfilled completed set session resumable", () => {
    expect(
      setAutopilotCompletionAction(
        stateWithClips([testClip("a", 600)]),
        setRequest({ targetDurationSeconds: 7200 }),
        false,
      ),
    ).toBe("save-current");
  });

  it("keeps the next continuation snapshot when it already started", () => {
    expect(
      setAutopilotCompletionAction(
        stateWithClips([testClip("a", 600)]),
        setRequest({ targetDurationSeconds: 7200 }),
        true,
      ),
    ).toBe("keep");
  });

  it("clears the set session once the requested duration is covered", () => {
    expect(
      setAutopilotCompletionAction(
        stateWithClips([testClip("a", 90), testClip("b", 90)]),
        setRequest({ targetCount: 160, targetDurationSeconds: 90 }),
        false,
      ),
    ).toBe("clear");
  });

  it("ignores non-set curator completions", () => {
    expect(
      setAutopilotCompletionAction(
        stateWithClips([testClip("a", 600)]),
        setRequest({
          sourceMetadata: { operation_scope: "track-pregeneration" },
        }),
        false,
      ),
    ).toBe("ignore");
  });
});

function temporaryRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-set-session-"));
  temporaryRoots.push(root);
  return root;
}

function setRequest(patch: Partial<CuratorRunRequest> = {}): CuratorRunRequest {
  return {
    providers: ["youtube", "pexels"],
    sourceMetadata: { operation_scope: "set-autopilot" },
    style: "techno crowd",
    targetCount: 160,
    targetDurationSeconds: 7200,
    ...patch,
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
