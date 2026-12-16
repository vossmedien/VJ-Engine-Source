import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoClips } from "../data/demoClips";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { createBeatClockRealtimeStore } from "../hooks/useBeatClockRealtimeStore";
import { de } from "../i18n/de";
import { createInitialBeatClockState } from "../lib/beatClock";
import { createInitialPlayerState } from "../lib/player";
import type { RuntimeStatus } from "../lib/runtime";
import { ControlApp } from "./ControlApp";
import { eventSetMessages } from "./eventSetMessages";

vi.mock("./ControlPlayerWorkspace", () => ({
  ControlPlayerWorkspace: () => <section data-panel="live" />,
}));
vi.mock("./ControlSupportPanels", () => ({
  ControlSupportPanels: ({ activeWorkspace }: { activeWorkspace: string }) => (
    <section data-panel={activeWorkspace} />
  ),
}));
vi.mock("./useEventSetPanelController", () => ({
  useEventSetConnectionStatus: () => false,
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("ControlApp workspace navigation", () => {
  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it("keeps Event Sets selectable while offline without redirecting to System", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(<ControlApp {...props()} />));

    const setText = eventSetMessages("de");
    const eventSetsTab = buttonWithText(container, setText.nav);

    expect(eventSetsTab.textContent).toContain(setText.disconnected);
    act(() => eventSetsTab.click());

    const shell = container.querySelector<HTMLElement>(".workspace-shell");
    const panel = container.querySelector<HTMLElement>('[role="tabpanel"]');
    expect(shell?.dataset.activeWorkspace).toBe("sets");
    expect(panel?.getAttribute("aria-labelledby")).toBe("workspace-tab-sets");
    expect(container.querySelector('[data-panel="sets"]')).not.toBeNull();
    expect(container.querySelector('[data-panel="system"]')).toBeNull();
  });

  it("renders one canonical header action for Output and New Session", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(<ControlApp {...props()} />));

    const buttons = [...container.querySelectorAll("button")];
    expect(
      buttons.filter((button) =>
        button.textContent?.includes(de.queue.newSession),
      ),
    ).toHaveLength(1);
    expect(
      buttons.filter((button) =>
        button.textContent?.includes(de.controls.openOutput),
      ),
    ).toHaveLength(1);
  });
});

function props() {
  const beatClock = fakeBeatClock();
  return {
    buildProvenance: null,
    runtimeStatus: {
      mode: "browser",
      paths: {
        root: "browser-preview",
        cache: "browser-preview",
        logs: "browser-preview",
        temp: "browser-preview",
      },
      versions: {
        chrome: "browser",
        electron: "not available",
        node: "not available",
      },
    } satisfies RuntimeStatus,
    playerState: createInitialPlayerState(demoClips),
    libraryClips: demoClips,
    displays: [
      {
        id: 1,
        label: "Main",
        width: 1920,
        height: 1080,
        x: 0,
        y: 0,
        primary: true,
      },
    ],
    selectedDisplayId: 1,
    onSelectedDisplayChange: vi.fn(),
    beatClock,
    beatClockRealtimeStore: createBeatClockRealtimeStore(beatClock),
    remoteStatus: null,
    locale: "de" as const,
    messages: de,
    onLocaleChange: vi.fn(),
    dispatchPlayerCommand: vi.fn(),
    resetPlaybackSession: vi.fn(),
    refreshLibrary: vi.fn(),
    openOutput: vi.fn(),
    closeOutput: vi.fn(),
  };
}

function fakeBeatClock(): UseBeatClockResult {
  return {
    state: createInitialBeatClockState(),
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

function buttonWithText(
  rootElement: HTMLElement,
  label: string,
): HTMLButtonElement {
  const button = [...rootElement.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(label),
  );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${label}`);
  }

  return button;
}
