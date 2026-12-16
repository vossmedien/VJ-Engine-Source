import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoClips } from "../data/demoClips";
import { de } from "../i18n/de";
import { createInitialBeatClockState } from "../lib/beatClock";
import { createInitialPlayerState } from "../lib/player";
import { RemoteLivePanel } from "./RemoteLivePanel";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("RemoteLivePanel", () => {
  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
  });

  it("separates sync, autoplay, and audio source controls", () => {
    const markup = renderPanel();

    expect(markup).toContain("Sync &amp; Wechsel");
    expect(markup).not.toContain("remote-live-overview");
    expect(markup).toContain("32 Beats · 0:15");
    expect(markup).toContain(de.remote.liveAutoplay);
    expect(markup).toContain(de.remote.liveAutoplayOn);
    expect(markup).toContain(de.scheduler.autoplayStop);
    expect(markup).toContain(de.scheduler.shuffleOff);
    expect(markup).toContain(de.beatClock.audioSource);
    expect(markup).toContain(de.beatClock.currentSource);
    expect(markup).toContain(de.remote.liveAudioHint);
    expect(markup).toContain(de.beatClock.systemAudio);
    expect(markup).toContain("remote-offset-nudges");
    expect(markup).toContain("-20ms");
    expect(markup).toContain("+20ms");
  });

  it("shows a clear paused autoplay state", () => {
    const markup = renderPanel({ autoplayEnabled: false });

    expect(markup).toContain(de.remote.liveAutoplayOff);
    expect(markup).toContain(de.scheduler.autoplayResume);
  });

  it("toggles shuffle from the phone live view", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy);

    act(() => {
      buttonWithText(container, de.scheduler.shuffleOff).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({
      command: "set-shuffle-enabled",
      enabled: true,
    });
  });

  it("turns shuffle off from the phone live view when it is active", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy, 1, {
      shuffleEnabled: true,
    });

    act(() => {
      buttonWithText(container, de.scheduler.shuffleOn).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({
      command: "set-shuffle-enabled",
      enabled: false,
    });
  });

  it("changes the beat switch interval from the phone live view", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy);

    act(() => {
      buttonWithText(container, "16").click();
    });

    expect(commandSpy).toHaveBeenCalledWith({
      command: "set-switch-interval",
      value: 16,
    });
  });

  it("surfaces missing system audio signal in the live summary", () => {
    const markup = renderPanel({ noSystemAudioSignal: true });

    expect(markup).toContain(de.beatClock.noSignalHelpTitle);
    expect(markup).toContain(de.beatClock.noSignalHelpBody);
    expect(markup).toContain(de.beatClock.retrySystemAudio);
    expect(markup).toContain(de.beatClock.useMicrophoneInput);
    expect(markup).toContain(de.beatClock.useSimulatorFallback);
    expect(markup).toContain("remote-live-audio-help");
  });

  it("treats silent system audio as missing signal even with a generic message", () => {
    const markup = renderPanel({ weakSystemAudio: true });

    expect(markup).toContain(de.beatClock.noSignalHelpTitle);
    expect(markup).toContain(de.beatClock.retrySystemAudio);
  });

  it("lets the phone recover from missing system audio signal", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy, 1, {
      noSystemAudioSignal: true,
    });

    act(() => {
      buttonWithText(container, de.beatClock.retrySystemAudio).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({
      command: "start-system-audio",
    });

    act(() => {
      buttonWithText(container, de.beatClock.useMicrophoneInput).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({ command: "start-live" });

    act(() => {
      buttonWithText(container, de.beatClock.useSimulatorFallback).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({ command: "start-simulator" });
  });

  it("requires a second tap before banning the current clip", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy);
    const banButton = buttonWithText(container, de.remote.actions.banClip);

    act(() => {
      banButton.click();
    });

    expect(commandSpy).not.toHaveBeenCalled();
    expect(container.textContent).toContain(de.remote.actions.banClipConfirm);
    expect(container.innerHTML).toContain(
      `aria-label="${de.remote.actions.banClipConfirmAccessible}"`,
    );

    act(() => {
      buttonWithText(container, de.remote.actions.banClipConfirm).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({ command: "ban-current-clip" });
  });

  it("opens output on the selected display from the phone live view", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy, 2);

    act(() => {
      buttonWithText(container, de.remote.actions.openOutput).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({
      command: "open-output",
      displayId: 2,
    });
  });

  it("shows one canonical close action while output is already open", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy, 2, {
      outputOpen: true,
    });

    expect(container.textContent).toContain(de.remote.actions.closeOutput);
    expect(container.textContent).not.toContain(de.remote.actions.focusOutput);
    expect(
      buttonWithText(container, de.remote.actions.next).classList.contains(
        "primary",
      ),
    ).toBe(true);
    expect(
      buttonWithText(container, de.remote.actions.pause).classList.contains(
        "primary",
      ),
    ).toBe(false);

    act(() => {
      buttonWithText(container, de.remote.actions.closeOutput).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({ command: "close-output" });
  });

  it("requires a second tap before enabling blackout", () => {
    const commandSpy = vi.fn();
    const { container } = renderInteractivePanel(commandSpy);

    act(() => {
      buttonWithText(container, de.remote.actions.blackout).click();
    });

    expect(commandSpy).not.toHaveBeenCalled();
    expect(container.textContent).toContain(de.remote.actions.blackoutConfirm);
    expect(container.innerHTML).toContain(
      `aria-label="${de.remote.actions.blackoutConfirmAccessible}"`,
    );

    act(() => {
      buttonWithText(container, de.remote.actions.blackoutConfirm).click();
    });

    expect(commandSpy).toHaveBeenCalledWith({ command: "toggle-blackout" });
  });
});

function renderPanel({
  autoplayEnabled = true,
  noSystemAudioSignal = false,
  weakSystemAudio = false,
}: {
  autoplayEnabled?: boolean;
  noSystemAudioSignal?: boolean;
  weakSystemAudio?: boolean;
} = {}): string {
  return renderToStaticMarkup(
    <RemoteLivePanel
      autoplayEnabled={autoplayEnabled}
      beatClockState={createInitialBeatClockState({
        bpm: noSystemAudioSignal || weakSystemAudio ? null : 128,
        confidence: noSystemAudioSignal || weakSystemAudio ? 0 : 0.82,
        energy: noSystemAudioSignal || weakSystemAudio ? 0.001 : undefined,
        message: noSystemAudioSignal
          ? "System audio capture has no signal."
          : weakSystemAudio
            ? "Beat onset detected."
            : undefined,
        mode: "system",
        status: "running",
      })}
      isCommandPending={() => false}
      messages={de}
      outputDisplayId={1}
      playerState={createInitialPlayerState(demoClips)}
      remoteConfidence={0.82}
      schedulerCountdownLabel="32 Beats · 0:15"
      schedulerProgress={0.44}
      onCommand={() => undefined}
    />,
  );
}

function renderInteractivePanel(
  onCommand: (command: Record<string, unknown>) => void,
  outputDisplayId = 1,
  options: {
    noSystemAudioSignal?: boolean;
    outputOpen?: boolean;
    shuffleEnabled?: boolean;
  } = {},
): { container: HTMLDivElement } {
  mountedContainer = document.createElement("div");
  document.body.append(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  const basePlayerState = createInitialPlayerState(demoClips);
  const playerState = {
    ...basePlayerState,
    outputOpen: Boolean(options.outputOpen),
    visual: {
      ...basePlayerState.visual,
      settings: {
        ...basePlayerState.visual.settings,
        shuffle: Boolean(options.shuffleEnabled),
      },
    },
  };

  act(() => {
    mountedRoot?.render(
      <RemoteLivePanel
        autoplayEnabled
        beatClockState={createInitialBeatClockState({
          bpm: options.noSystemAudioSignal ? null : 128,
          confidence: options.noSystemAudioSignal ? 0 : 0.82,
          energy: options.noSystemAudioSignal ? 0.001 : undefined,
          message: options.noSystemAudioSignal
            ? "System audio capture has no signal."
            : undefined,
          mode: "system",
          status: "running",
        })}
        isCommandPending={() => false}
        messages={de}
        outputDisplayId={outputDisplayId}
        playerState={playerState}
        remoteConfidence={0.82}
        schedulerCountdownLabel="32 Beats · 0:15"
        schedulerProgress={0.44}
        onCommand={onCommand}
      />,
    );
  });

  return { container: mountedContainer };
}

function buttonWithText(
  container: HTMLElement,
  label: string,
): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(label),
  );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${label}`);
  }

  return button;
}
