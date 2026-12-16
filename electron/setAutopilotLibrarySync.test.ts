import { describe, expect, it } from "vitest";
import { createInitialPlayerState, type MediaClip } from "./playerState";
import { setAutopilotAwareLibrarySyncOptions } from "./setAutopilotLibrarySync";
import type { SetAutopilotSessionSnapshot } from "./setAutopilotSession";

describe("setAutopilotAwareLibrarySyncOptions", () => {
  it("keeps ordinary library refreshes unchanged without an active set", () => {
    expect(
      setAutopilotAwareLibrarySyncOptions({
        options: { mode: "append-new" },
        snapshot: null,
        state: createInitialPlayerState([]),
      }),
    ).toEqual({ mode: "append-new" });
  });

  it("turns generic refreshes into fill-target while a set is underfilled", () => {
    expect(
      setAutopilotAwareLibrarySyncOptions({
        options: { mode: "append-new" },
        snapshot: setSnapshot({ minDurationSeconds: 12 }),
        state: createInitialPlayerState([testClip("clip-a", 45)]),
      }),
    ).toEqual({
      minDurationSeconds: 12,
      mode: "fill-target",
      targetCount: 160,
      targetDurationSeconds: 7200,
    });
  });

  it("does not override an explicit fill-target sync", () => {
    expect(
      setAutopilotAwareLibrarySyncOptions({
        options: {
          mode: "fill-target",
          targetCount: 4,
          targetDurationSeconds: 240,
        },
        snapshot: setSnapshot(),
        state: createInitialPlayerState([testClip("clip-a", 45)]),
      }),
    ).toEqual({
      mode: "fill-target",
      targetCount: 4,
      targetDurationSeconds: 240,
    });
  });

  it("keeps explicit replace refreshes destructive after the set target is covered", () => {
    expect(
      setAutopilotAwareLibrarySyncOptions({
        options: { mode: "replace" },
        snapshot: setSnapshot({ targetCount: 2, targetDurationSeconds: 90 }),
        state: createInitialPlayerState([
          testClip("clip-a", 90),
          testClip("clip-b", 90),
        ]),
      }),
    ).toEqual({ mode: "replace" });
  });

  it("allows non-destructive appends after the set target is covered", () => {
    expect(
      setAutopilotAwareLibrarySyncOptions({
        options: { mode: "append-context", targetCount: 3 },
        snapshot: setSnapshot({ targetCount: 2, targetDurationSeconds: 90 }),
        state: createInitialPlayerState([
          testClip("clip-a", 90),
          testClip("clip-b", 90),
        ]),
      }),
    ).toEqual({ mode: "append-context", targetCount: 3 });
  });
});

function setSnapshot(
  patch: Partial<SetAutopilotSessionSnapshot["request"]> = {},
): SetAutopilotSessionSnapshot {
  return {
    lastRunId: "curator_previous",
    request: {
      providers: ["youtube", "pexels", "pixabay"],
      sourceMetadata: { operation_scope: "set-autopilot" },
      targetCount: 160,
      targetDurationSeconds: 7200,
      ...patch,
    },
    updatedAt: "2026-07-07T12:00:00.000Z",
    version: 1,
  };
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
