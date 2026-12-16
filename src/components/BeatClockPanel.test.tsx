import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { de } from "../i18n/de";
import { createInitialBeatClockState } from "../lib/beatClock";
import { BeatClockPanel } from "./BeatClockPanel";

describe("BeatClockPanel", () => {
  it("shows the no-signal recovery callout for silent system audio", () => {
    const markup = renderToStaticMarkup(
      <BeatClockPanel
        beatClock={fakeBeatClock({
          bpm: null,
          confidence: 0,
          energy: 0,
          message: "Beat onset detected.",
          mode: "system",
          status: "running",
        })}
        messages={de}
      />,
    );

    expect(markup).toContain(de.beatClock.noSignalHelpTitle);
    expect(markup).toContain(de.beatClock.noSignalHelpBody);
    expect(markup).toContain(de.beatClock.retrySystemAudio);
    expect(markup).toContain(de.beatClock.useMicrophoneInput);
    expect(markup).toContain(de.beatClock.useSimulatorFallback);
    expect(markup).not.toContain("Beat erkannt");
  });
});

function fakeBeatClock(
  overrides: Partial<UseBeatClockResult["state"]>,
): UseBeatClockResult {
  return {
    state: createInitialBeatClockState(overrides),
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
