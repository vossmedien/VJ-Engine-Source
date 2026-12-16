import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBeatClock, type UseBeatClockResult } from "./useBeatClock";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("useBeatClock", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
  });

  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    delete window.vjEngine;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("coalesces overlapping native system audio starts", async () => {
    const nativeStart = deferred<SystemAudioStartResult>();
    const stopNativeSystemAudio = vi.fn(async () => ({ ok: true }));
    const startNativeSystemAudio = vi.fn(() => nativeStart.promise);
    const unsubscribeFrame = vi.fn();
    const unsubscribeError = vi.fn();
    let beatClock: UseBeatClockResult | null = null;

    window.vjEngine = {
      startNativeSystemAudio,
      stopNativeSystemAudio,
      onNativeSystemAudioFrame: vi.fn(() => unsubscribeFrame),
      onNativeSystemAudioError: vi.fn(() => unsubscribeError),
    } as unknown as NonNullable<typeof window.vjEngine>;
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(
        <BeatClockHarness
          onRender={(value) => {
            beatClock = value;
          }}
        />,
      );
      await Promise.resolve();
    });

    const result = requireBeatClockResult(beatClock);

    await act(async () => {
      const firstStart = result.startSystemAudio();
      const secondStart = result.startSystemAudio();

      await Promise.resolve();
      expect(startNativeSystemAudio).toHaveBeenCalledTimes(1);

      nativeStart.resolve({ ok: true });
      await Promise.all([firstStart, secondStart]);
    });

    expect(startNativeSystemAudio).toHaveBeenCalledTimes(1);
    expect(stopNativeSystemAudio).not.toHaveBeenCalled();

    await act(async () => {
      requireBeatClockResult(beatClock).stop();
      await flushPromises();
    });

    expect(requireBeatClockResult(beatClock).state).toMatchObject({
      bpm: null,
      confidence: 0,
      energy: 0,
      mode: "idle",
      status: "idle",
    });
    expect(stopNativeSystemAudio).toHaveBeenCalledTimes(1);
  });

  it("does not restart an already running native system audio capture", async () => {
    const startNativeSystemAudio = vi.fn(async () => ({ ok: true }));
    const stopNativeSystemAudio = vi.fn(async () => ({ ok: true }));
    let beatClock: UseBeatClockResult | null = null;

    window.vjEngine = {
      startNativeSystemAudio,
      stopNativeSystemAudio,
      onNativeSystemAudioFrame: vi.fn(() => vi.fn()),
      onNativeSystemAudioError: vi.fn(() => vi.fn()),
    } as unknown as NonNullable<typeof window.vjEngine>;
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(
        <BeatClockHarness
          onRender={(value) => {
            beatClock = value;
          }}
        />,
      );
      await flushPromises();
    });

    await act(async () => {
      await requireBeatClockResult(beatClock).startSystemAudio();
      await flushPromises();
      await requireBeatClockResult(beatClock).startSystemAudio();
      await flushPromises();
    });

    expect(startNativeSystemAudio).toHaveBeenCalledTimes(1);
    expect(stopNativeSystemAudio).not.toHaveBeenCalled();
  });

  it("keeps a valid silent native capture running until audio appears", async () => {
    vi.useFakeTimers();
    const stopNativeSystemAudio = vi.fn(async () => ({ ok: true }));
    const startNativeSystemAudio = vi.fn(async () => ({ ok: true }));
    const unsubscribeFrame = vi.fn();
    const unsubscribeError = vi.fn();
    let beatClock: UseBeatClockResult | null = null;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          mediaDevice({
            deviceId: "background-music",
            label: "Background Music (Virtual)",
          }),
        ]),
      },
    });
    window.vjEngine = {
      startNativeSystemAudio,
      stopNativeSystemAudio,
      onNativeSystemAudioFrame: vi.fn(() => unsubscribeFrame),
      onNativeSystemAudioError: vi.fn(() => unsubscribeError),
    } as unknown as NonNullable<typeof window.vjEngine>;
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(
        <BeatClockHarness
          onRender={(value) => {
            beatClock = value;
          }}
        />,
      );
      await flushPromises();
    });

    await act(async () => {
      await requireBeatClockResult(beatClock).startSystemAudio();
      await flushPromises();
    });

    expect(startNativeSystemAudio).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(12000);
      await flushPromises();
    });

    expect(startNativeSystemAudio).toHaveBeenCalledTimes(1);
    expect(stopNativeSystemAudio).not.toHaveBeenCalled();
    expect(requireBeatClockResult(beatClock).state).toMatchObject({
      mode: "system",
      status: "running",
      message: "System audio capture has no signal.",
    });
  });

  it("does not synchronously persist every high-frequency beat frame", async () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    let beatClock: UseBeatClockResult | null = null;
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(
        <BeatClockHarness
          onRender={(value) => {
            beatClock = value;
          }}
        />,
      );
      await flushPromises();
    });
    const writesAfterMount = setItem.mock.calls.length;

    act(() => requireBeatClockResult(beatClock).startSimulator());
    act(() => vi.advanceTimersByTime(1_000));
    expect(setItem).toHaveBeenCalledTimes(writesAfterMount);

    act(() => requireBeatClockResult(beatClock).setOffset(75));
    expect(setItem).toHaveBeenCalledTimes(writesAfterMount + 1);
  });
});

function BeatClockHarness({
  onRender,
}: {
  onRender: (value: UseBeatClockResult) => void;
}) {
  onRender(useBeatClock());

  return null;
}

function deferred<T>(): {
  promise: Promise<T>;
  reject: (error: unknown) => void;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, reject, resolve };
}

function requireBeatClockResult(
  value: UseBeatClockResult | null,
): UseBeatClockResult {
  if (!value) {
    throw new Error("BeatClock hook did not render.");
  }

  return value;
}

function reactActEnvironment(): { IS_REACT_ACT_ENVIRONMENT?: boolean } {
  return globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function mediaDevice(overrides: Partial<MediaDeviceInfo>): MediaDeviceInfo {
  return {
    deviceId: "device",
    groupId: "group",
    kind: "audioinput",
    label: "Device",
    toJSON: () => ({}),
    ...overrides,
  };
}
