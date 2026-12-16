import { describe, expect, it } from "vitest";
import type { BridgeBeatClockState } from "./beatClockBridge";
import { SystemBeatClockAuthority } from "./systemBeatClockAuthority";

describe("SystemBeatClockAuthority", () => {
  it("keeps fresh renderer analysis authoritative and falls back to main", () => {
    let now = 1000;
    const authority = new SystemBeatClockAuthority(() => now, 1000);

    authority.reset(beatState(110.7, "main-start"));
    authority.updateRenderer(beatState(120.1, "renderer"));
    expect(authority.updateMain(beatState(195.4, "main-race"))).toMatchObject({
      bpm: 120.1,
      message: "renderer",
    });

    now += 1001;
    expect(
      authority.updateMain(beatState(119.9, "main-fallback")),
    ).toMatchObject({
      bpm: 119.9,
      message: "main-fallback",
    });
  });

  it("resets renderer ownership across stop and restart", () => {
    const authority = new SystemBeatClockAuthority(() => 1000);
    authority.updateRenderer(beatState(120, "renderer"));
    authority.reset(beatState(null, "stopped", "idle"));

    expect(authority.updateMain(beatState(124, "new-main"))).toMatchObject({
      bpm: 124,
      message: "new-main",
    });
  });
});

function beatState(
  bpm: number | null,
  message: string,
  mode: BridgeBeatClockState["mode"] = "system",
): BridgeBeatClockState {
  return {
    bands: { high: 0.1, low: 0.2, mid: 0.1 },
    bpm,
    confidence: bpm ? 0.64 : 0,
    energy: bpm ? 0.2 : 0,
    message,
    mode,
    onset: false,
    phase: 0,
    status: mode === "idle" ? "idle" : "running",
    visualOffsetMs: 0,
  };
}
