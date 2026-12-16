import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { MusicSourcesPanel } from "./MusicSourcesPanel";

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const originalVjEngine = window.vjEngine;

describe("MusicSourcesPanel", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    window.vjEngine = originalVjEngine;
  });

  it("selects a DJ source through the local Electron bridge", async () => {
    const setTrackSourceSelection = vi.fn().mockResolvedValue({ ok: true });
    window.vjEngine = bridge({ setTrackSourceSelection });
    await mount();

    const select = container?.querySelector("select");
    if (!select) throw new Error("source select missing");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value",
      )?.set;
      setter?.call(select, "traktor");
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(setTrackSourceSelection).toHaveBeenCalledWith({
      mode: "manual",
      sourceId: "traktor",
    });
  });

  it("imports a local plan without starting discovery or AI", async () => {
    const importTrackPlanFile = vi.fn().mockResolvedValue({
      ok: true,
      fileName: "warehouse.m3u8",
      imported: 2,
      status: trackStatus().manualSetlist,
    });
    window.vjEngine = bridge({ importTrackPlanFile });
    await mount();

    const button = [...(container?.querySelectorAll("button") ?? [])].find(
      (candidate) =>
        candidate.textContent?.includes(de.operations.trackSourceImportFile),
    );
    if (!button) throw new Error("import button missing");
    await act(async () => {
      button.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(importTrackPlanFile).toHaveBeenCalledOnce();
    expect(container?.textContent).toContain("2 Tracks aus warehouse.m3u8");
  });

  it("prepares local visual mappings without starting generation", async () => {
    const prepareTrackVisualPlan = vi.fn().mockResolvedValue({
      entries: [],
      generatedAt: new Date(0).toISOString(),
      missingTracks: 0,
      readyTracks: 1,
      recentWindow: 24,
      totalTracks: 1,
    });
    window.vjEngine = bridge({ prepareTrackVisualPlan });
    await mount();

    const button = [...(container?.querySelectorAll("button") ?? [])].find(
      (candidate) =>
        candidate.textContent?.includes(de.operations.trackVisualPlanPrepare),
    );
    if (!button) throw new Error("prepare button missing");
    await act(async () => {
      button.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(prepareTrackVisualPlan).toHaveBeenCalledOnce();
    expect(container?.textContent).toContain("Lokale Visuals: 1/1 Tracks.");
  });

  it("never presents an imported plan position as the live track", async () => {
    window.vjEngine = bridge({});
    await mount();

    const horizons = container?.querySelectorAll(
      ".music-source-horizons > div",
    );
    expect(horizons?.[0]?.textContent).toContain(
      de.operations.trackSourceCurrent,
    );
    expect(horizons?.[0]?.textContent).toContain(de.operations.trackNoTrack);
    expect(horizons?.[0]?.textContent).not.toContain("Warehouse");
    expect(horizons?.[2]?.textContent).toContain("Warehouse");
  });

  it("shows the selected DJ source plan instead of hiding it behind manual import", async () => {
    const status = trackStatus();
    status.playbackSources![0] = {
      ...status.playbackSources![0],
      authoritative: true,
      upcomingTracks: [
        {
          artists: ["DJ Source"],
          id: "source-plan-1",
          providerId: "traktor",
          source: "plan",
          title: "Detected Next",
        },
      ],
    };
    status.selection = {
      authoritativeSourceId: "traktor",
      mode: "manual",
      reason: "manual",
      selectedSourceId: "traktor",
    };
    window.vjEngine = bridge({
      getTrackProviderStatus: vi.fn().mockResolvedValue(status),
    });

    await mount();

    expect(container?.textContent).toContain("Traktor Pro - 1");
    expect(container?.textContent).toContain("Detected Next");
    expect(container?.textContent).not.toContain("warehouse.m3u8 - 1");
  });

  it("does not repeat a fader-confirmed live track as the loaded horizon", async () => {
    const status = trackStatus();
    const liveTrack: TrackTimelineItem = {
      artists: ["DJ Source"],
      deck: 2,
      id: "live-track",
      isOnAir: false,
      providerId: "generic-websocket",
      source: "current",
      title: "Live Fader Track",
    };
    status.playbackSources![0] = {
      ...status.playbackSources![0],
      authoritative: true,
      connected: true,
      currentTrack: liveTrack,
      loadedTracks: [
        { ...liveTrack, source: "loaded-deck" },
        {
          artists: ["DJ Source"],
          deck: 1,
          id: "loaded-track",
          isOnAir: false,
          providerId: "generic-websocket",
          source: "loaded-deck",
          title: "Prepared Track",
        },
      ],
    };
    status.selection = {
      authoritativeSourceId: "traktor",
      mode: "manual",
      reason: "manual",
      selectedSourceId: "traktor",
    };
    window.vjEngine = bridge({
      getTrackProviderStatus: vi.fn().mockResolvedValue(status),
    });

    await mount();

    const horizons = container?.querySelectorAll(
      ".music-source-horizons > div",
    );
    expect(horizons?.[0]?.textContent).toContain("Live Fader Track");
    expect(horizons?.[1]?.textContent).toContain("Prepared Track");
    expect(horizons?.[1]?.textContent).not.toContain("Live Fader Track");
    expect(horizons?.[2]?.textContent).toContain("Warehouse");
    expect(horizons?.[2]?.textContent).not.toContain("Prepared Track");
  });

  it("opens bundled bridge resources for bridge-backed sources", async () => {
    const status = trackStatus();
    status.playbackSources![0] = {
      ...status.playbackSources![0],
      authoritative: true,
      id: "ableton-live",
      name: "Ableton Live",
    };
    status.selection = {
      authoritativeSourceId: "ableton-live",
      mode: "manual",
      reason: "manual",
      selectedSourceId: "ableton-live",
    };
    const openTrackSourceBridgeFolder = vi.fn().mockResolvedValue({ ok: true });
    window.vjEngine = bridge({
      getTrackProviderStatus: vi.fn().mockResolvedValue(status),
      openTrackSourceBridgeFolder,
    });
    await mount();

    const button = [...(container?.querySelectorAll("button") ?? [])].find(
      (candidate) =>
        candidate.textContent?.includes(de.operations.trackSourceOpenBridge),
    );
    if (!button) throw new Error("bridge folder button missing");
    await act(async () => {
      button.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(openTrackSourceBridgeFolder).toHaveBeenCalledOnce();
  });
});

async function mount() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<MusicSourcesPanel messages={de} />);
    await Promise.resolve();
    await Promise.resolve();
  });
}

function bridge(overrides: Record<string, unknown>) {
  return {
    clearTrackPlan: vi.fn(),
    getTrackProviderStatus: vi.fn().mockResolvedValue(trackStatus()),
    importTrackPlanFile: vi.fn(),
    openTrackSourceBridgeFolder: vi.fn(),
    prepareTrackVisualPlan: vi.fn(),
    setActiveTrackPlanTrack: vi.fn(),
    setTrackSourceSelection: vi.fn(),
    ...overrides,
  } as unknown as NonNullable<typeof window.vjEngine>;
}

function trackStatus(): TrackProvidersStatus {
  const planTrack: TrackTimelineItem = {
    artists: ["DJ One"],
    id: "plan-1",
    providerId: "manual-setlist",
    source: "setlist",
    title: "Warehouse",
  };
  return {
    curatorLive: {
      connected: false,
      currentTrack: null,
      enabled: false,
      id: "playlist-curator",
      upcomingTracks: [],
    },
    manualSetlist: {
      activeIndex: 0,
      activeTrack: planTrack,
      configured: true,
      count: 1,
      id: "manual-setlist",
      sourceLabel: "warehouse.m3u8",
      tracks: [planTrack],
    },
    playbackSources: [
      {
        available: true,
        capabilities: {
          currentTrack: true,
          loadedDecks: true,
          upcomingTracks: true,
        },
        connected: false,
        currentTrack: null,
        health: "needs-setup",
        id: "traktor",
        kind: "dj-software",
        loadedTracks: [],
        name: "Traktor Pro",
        running: false,
        setupHint: "Broadcasting aktivieren.",
        upcomingTracks: [],
      },
    ],
    selection: {
      authoritativeSourceId: null,
      mode: "auto",
      reason: "none",
      selectedSourceId: null,
    },
    shazamkit: {
      appServiceConfigured: false,
      available: false,
      bundleId: "de.vossmedien.vjengine",
      configured: false,
      helperInstalled: false,
      id: "shazamkit",
      mode: "missing-helper",
      note: "unavailable",
      requiredAppService: "ShazamKit",
    },
    songContexts: [],
    visualPlan: {
      entries: [],
      generatedAt: new Date(0).toISOString(),
      missingTracks: 0,
      readyTracks: 1,
      recentWindow: 24,
      totalTracks: 1,
    },
  };
}
