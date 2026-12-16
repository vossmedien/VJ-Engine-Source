import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoClips } from "../data/demoClips";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { de } from "../i18n/de";
import { createInitialBeatClockState } from "../lib/beatClock";
import { createInitialPlayerState } from "../lib/player";
import { liveCockpitTracks } from "../lib/liveCockpitTracks";
import { LiveCockpitOverview } from "./LiveCockpitOverview";

describe("LiveCockpitOverview", () => {
  it("renders preview context and a compact live status strip", () => {
    const playerState = createInitialPlayerState(demoClips);
    const markup = renderToStaticMarkup(
      <LiveCockpitOverview
        beatClock={fakeBeatClock()}
        messages={de}
        playerState={playerState}
        remoteStatus={null}
      />,
    );

    expect(markup).toContain(de.cockpit.now);
    expect(markup).toContain(demoClips[0]?.title);
    expect(markup).toContain(de.cockpit.next);
    expect(markup).toContain(demoClips[1]?.title);
    expect(markup).toContain("live-cockpit-track program");
    expect(markup).toContain("live-cockpit-track cue");
    expect(markup).toContain("live-cockpit-transition");
    expect(markup).toContain(de.preview.crossfade);
    expect(markup).toContain("live-cockpit-status");
    expect(markup).toContain("128.0");
    expect(markup).toContain(de.remote.outputClosed);
  });

  it("derives now and next from the active deck instead of queue selection", () => {
    const base = createInitialPlayerState(demoClips);
    const playerState = {
      ...base,
      selectedClipId: demoClips[0]?.id ?? null,
      layers: {
        ...base.layers,
        A: { ...base.layers.A, clipId: demoClips[1]?.id ?? null },
        B: { ...base.layers.B, clipId: demoClips[2]?.id ?? null },
      },
    };

    expect(liveCockpitTracks(playerState)).toEqual({
      now: demoClips[1],
      next: demoClips[2],
    });
  });
});

function fakeBeatClock(): UseBeatClockResult {
  return {
    state: createInitialBeatClockState({ bpm: 128, confidence: 0.9 }),
    devices: [],
    selectedDeviceId: "",
    setSelectedDeviceId: vi.fn(),
    refreshDevices: vi.fn(),
    startLive: vi.fn(),
    startSystemAudio: vi.fn(),
    retrySystemAudio: vi.fn(),
    startSimulator: vi.fn(),
    stop: vi.fn(),
    tap: vi.fn(),
    toggleLock: vi.fn(),
    setOffset: vi.fn(),
  };
}
