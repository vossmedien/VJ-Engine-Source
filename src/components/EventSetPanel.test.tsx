import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CuratorConnectionPanel } from "./CuratorConnectionPanel";
import { EventSetPanel } from "./EventSetPanel";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root && container) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  delete window.vjEngine;
  vi.restoreAllMocks();
});

describe("EventSetPanel", () => {
  it("loads cached sets and activates the selected immutable version", async () => {
    const activateEventSet = vi.fn().mockResolvedValue(status());
    const onConnectionChange = vi.fn();
    window.vjEngine = api({ activateEventSet });
    await mount(
      <EventSetPanel locale="de" onConnectionChange={onConnectionChange} />,
    );

    expect(container?.textContent).toContain("Sommerparty");
    expect(container?.textContent).toContain("Track-Abdeckung");
    expect(onConnectionChange).toHaveBeenLastCalledWith(true);
    await click("Für Show auswählen");
    expect(activateEventSet).toHaveBeenCalledWith({
      eventSetId: "set-1",
      versionId: "version-1",
      mode: "manual",
    });
  });

  it("shows a compact connection state without inactive set controls", async () => {
    const disconnected = status();
    disconnected.connection.connected = false;
    disconnected.sets = [];
    disconnected.state.activeEventSetId = null;
    disconnected.state.activeVersionId = null;
    window.vjEngine = api({
      getEventSetStatus: vi.fn().mockResolvedValue(disconnected),
    });

    await mount(<CuratorConnectionPanel locale="de" />);

    expect(container?.textContent).toContain("Nicht verbunden");
    expect(container?.textContent).toContain("Curator verbinden");
    expect(container?.querySelector("select")).toBeNull();
    expect(container?.querySelector(".event-set-empty")).toBeNull();
    expect(container?.querySelector(".is-disconnected")).not.toBeNull();
  });

  it("shows a compact empty state after connecting without sets", async () => {
    const connectedEmpty = status();
    connectedEmpty.sets = [];
    connectedEmpty.state.activeEventSetId = null;
    connectedEmpty.state.activeVersionId = null;
    window.vjEngine = api({
      getEventSetStatus: vi.fn().mockResolvedValue(connectedEmpty),
    });

    await mount(<EventSetPanel locale="de" />);

    expect(container?.querySelector(".event-set-empty")).not.toBeNull();
    expect(container?.querySelector("select")).toBeNull();
    expect(container?.textContent).toContain(
      "Noch keine Playlists für Shows synchronisiert",
    );
  });

  it("requires explicit cost confirmation before starting AI preparation", async () => {
    const prepareEventSet = vi.fn().mockResolvedValue(preparation());
    window.vjEngine = api({ prepareEventSet });
    await mount(<EventSetPanel locale="en" />);

    const ai = inputByLabel("Allow Google AI") as HTMLInputElement;
    await act(async () => ai.click());
    const prepare = button("Prepare visuals");
    expect(prepare.disabled).toBe(true);
    const confirm = inputByLabel("Explicitly confirm cost") as HTMLInputElement;
    await act(async () => confirm.click());
    expect(prepare.disabled).toBe(true);
    await changeInput("AI budget (USD)", "5");
    expect(prepare.disabled).toBe(false);
    await act(async () => prepare.click());
    expect(prepareEventSet).toHaveBeenCalledWith(
      expect.objectContaining({
        includeAi: true,
        aiCostConfirmed: true,
      }),
    );
  });

  it("keeps Spotify playback controls disabled in manual mode", async () => {
    window.vjEngine = api();
    await mount(<EventSetPanel locale="en" />);

    expect(button("Start set").disabled).toBe(true);
    expect(button("Pause").disabled).toBe(true);
    expect(button("Resume").disabled).toBe(true);
    expect(button("Previous").disabled).toBe(false);
    expect(button("Next").disabled).toBe(false);
  });
});

async function mount(element: React.ReactNode): Promise<void> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function click(text: string): Promise<void> {
  await act(async () => button(text).click());
}

function button(text: string): HTMLButtonElement {
  const candidate = [...(container?.querySelectorAll("button") ?? [])].find(
    (item) => item.textContent?.includes(text) || item.title === text,
  );
  if (!(candidate instanceof HTMLButtonElement))
    throw new Error(`button not found: ${text}`);
  return candidate;
}

function inputByLabel(text: string): HTMLInputElement {
  const label = [...(container?.querySelectorAll("label") ?? [])].find((item) =>
    item.textContent?.includes(text),
  );
  const input = label?.querySelector("input");
  if (!(input instanceof HTMLInputElement))
    throw new Error(`input not found: ${text}`);
  return input;
}

async function changeInput(label: string, value: string): Promise<void> {
  await act(async () => {
    const element = inputByLabel(label);
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function api(overrides: Partial<VjEngineApi> = {}): VjEngineApi {
  return {
    getEventSetStatus: vi.fn().mockResolvedValue(status()),
    onEventSetStatus: vi.fn(() => () => undefined),
    activateEventSet: vi.fn().mockResolvedValue(status()),
    prepareEventSet: vi.fn().mockResolvedValue(preparation()),
    ...overrides,
  } as unknown as VjEngineApi;
}

function status(): EventSetRuntimeStatus {
  return {
    connection: {
      connected: true,
      baseUrl: "https://curator.example",
      deviceId: "vj-test",
      deviceName: "Test Mac",
      scopes: ["event-sets:read"],
      spotifyLiveEnabled: false,
    },
    sets: [
      {
        id: "set-1",
        title: "Sommerparty",
        activeVersionId: "version-1",
        latestVersionId: "version-1",
        latestVersionNumber: 1,
        trackCount: 100,
        contentHash: "a".repeat(64),
        syncedAt: "2026-07-14T12:00:00.000Z",
      },
    ],
    state: {
      activeEventSetId: "set-1",
      activeVersionId: "version-1",
      manualPosition: 0,
      mode: "manual",
    },
    current: {
      canonicalTrackId: "track-1",
      eventSetTrackId: "track-1",
      position: 0,
      title: "Track One",
      artist: "Artist",
      matchQuality: "manual",
      source: "event-set",
    },
    next: null,
    preparation: { ...preparation(), errorCode: null },
    staleVersion: false,
    liveUpdatedAt: null,
    remainingTrackMs: null,
    error: null,
    updatedAt: "2026-07-14T12:00:00.000Z",
  };
}

function preparation(): EventSetPreparationJobStatus {
  return {
    id: "prep-1",
    eventSetId: "set-1",
    versionId: "version-1",
    status: "partial",
    revision: 1,
    readyTracks: 20,
    totalTracks: 100,
    poolReady: 12,
    offlineReady: false,
    config: {
      targetPerTrack: 2,
      poolTarget: 24,
      includeAi: false,
      aiBudgetUsd: 0,
    },
    tasks: [],
  };
}
