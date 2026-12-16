import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { RemoteTrackProviderPanel } from "./RemoteTrackProviderPanel";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("RemoteTrackProviderPanel", () => {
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
    vi.unstubAllGlobals();
  });

  it("shows Curator live, manual set and Shazam without a local Spotify login", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(statusPayload()));
    vi.stubGlobal("fetch", fetchMock);
    await mount();

    expect(container?.textContent).toContain("Playlist Curator");
    expect(container?.textContent).toContain("Aktueller Track - Artist");
    expect(container?.textContent).toContain("ShazamKit");
    expect(container?.textContent).toContain("Manueller Track - DJ");
    expect(container?.textContent).not.toContain("SPOTIFY_CLIENT_SECRET");
    expect(container?.textContent).not.toContain("Redirect-URI");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/track-sources/status?token=remote-token",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("imports a plain text setlist through the authenticated remote API", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(statusPayload()))
      .mockResolvedValueOnce(jsonResponse({ ok: true, result: { ok: true } }))
      .mockResolvedValueOnce(jsonResponse(statusPayload()));
    vi.stubGlobal("fetch", fetchMock);
    await mount();
    const textarea = container?.querySelector("textarea");
    if (!textarea) throw new Error("textarea missing");

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(textarea, "DJ - Neuer Track");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = [...(container?.querySelectorAll("button") ?? [])].find(
      (candidate) =>
        candidate.textContent?.includes(de.operations.setlistImport),
    );
    if (!button) throw new Error("import button missing");
    await act(async () => {
      button.click();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/track-sources/manual-setlist?token=remote-token",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("selects Traktor explicitly without enabling an Event Set", async () => {
    const selectedStatus = statusPayload();
    selectedStatus.status.selection = {
      mode: "manual",
      selectedSourceId: "traktor",
      authoritativeSourceId: "traktor",
      reason: "manual",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(statusPayload()))
      .mockResolvedValueOnce(jsonResponse({ ok: true, result: { ok: true } }))
      .mockResolvedValueOnce(jsonResponse(selectedStatus));
    vi.stubGlobal("fetch", fetchMock);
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

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/track-sources/selection?token=remote-token",
      expect.objectContaining({
        body: JSON.stringify({ mode: "manual", sourceId: "traktor" }),
        method: "POST",
      }),
    );
  });
});

async function mount() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <RemoteTrackProviderPanel messages={de} token="remote-token" />,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

function jsonResponse(value: unknown) {
  return { json: async () => value } as Response;
}

function statusPayload(): { ok: true; status: TrackProvidersStatus } {
  const current: TrackTimelineItem = {
    id: "current",
    providerId: "playlist-curator",
    source: "current",
    title: "Aktueller Track",
    artists: ["Artist"],
  };
  const manual: TrackTimelineItem = {
    id: "manual",
    providerId: "manual-setlist",
    source: "setlist",
    title: "Manueller Track",
    artists: ["DJ"],
  };
  return {
    ok: true,
    status: {
      selection: {
        mode: "auto",
        selectedSourceId: null,
        authoritativeSourceId: null,
        reason: "none",
      },
      playbackSources: [
        {
          id: "traktor",
          name: "Traktor Pro",
          kind: "dj-software",
          available: true,
          connected: false,
          running: false,
          capabilities: { currentTrack: true, upcomingTracks: true },
          currentTrack: null,
          health: "needs-setup",
          setupHint: "Broadcasting aktivieren.",
          upcomingTracks: [],
        },
      ],
      curatorLive: {
        id: "playlist-curator",
        connected: true,
        enabled: true,
        currentTrack: current,
        upcomingTracks: [],
      },
      manualSetlist: {
        id: "manual-setlist",
        activeIndex: 0,
        activeTrack: manual,
        configured: true,
        count: 1,
        sourceLabel: "Offline",
        tracks: [manual],
      },
      shazamkit: {
        id: "shazamkit",
        appServiceConfigured: true,
        appServiceStatusSource: "runtime",
        appServiceStatus: "configured",
        available: true,
        canAttemptRecognition: true,
        bundleId: "de.vossmedien.vjengine",
        configured: true,
        helperInstalled: true,
        mode: "native-helper",
        note: "ready",
        requiredAppService: "ShazamKit",
      },
      songContexts: [
        {
          id: "context-current",
          trackId: "current",
          providerId: "playlist-curator",
          source: "current",
          position: 0,
          title: current.title,
          artist: "Artist",
          contextSource: "metadata",
          contextSummary: "Dance",
          lyricsSummary: "",
          searchTerm: "dance",
          summary: "Current context",
        },
      ],
    },
  };
}
