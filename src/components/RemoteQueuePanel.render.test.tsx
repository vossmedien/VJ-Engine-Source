import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import type { MediaClip, PlayerState } from "../lib/player";
import { RemoteLibraryRow } from "./RemoteLibraryRow";
import { RemoteQueuePanel } from "./RemoteQueuePanel";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("RemoteQueuePanel rendering", () => {
  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    vi.unstubAllGlobals();
  });

  it("keeps playlist rows compact with a primary play action and menu", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a"), fakeClip("clip-b")]}
        libraryClips={[
          fakeClip("clip-a"),
          fakeClip("clip-b", { providerId: "ai-google" }),
        ]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-queue-play-button");
    expect(markup).toContain("remote-queue-more-actions");
    expect(markup).toContain("remote-queue-focus-poster");
    expect(markup).toContain("/media/clip-a.jpg");
    expect(markup).toContain(de.queue.playNow);
    expect(markup).toContain(de.queue.moreActions);
    expect(markup).not.toContain(de.queue.newSession);
    expect(markup).toContain('data-clip-id="clip-b"');
    expect(markup).toContain(de.remote.mediaModes.playlist);
    expect(markup).toContain(de.remote.mediaModes.library);
    expect(markup).toContain("remote-media-mode-header");
    expect(markup).toContain(
      de.remote.mediaModeDetails.playlist
        .replace("{count}", "2")
        .replace("{next}", "clip-b"),
    );
    expect(markup).toContain(de.library.title);
    expect(markup).toContain(de.remote.discovery);
    expect(markup).toContain(de.remote.discoveryStates.idle);
    expect(markup).toContain("remote-media-status-bar");
    expect(markup).toContain("remote-media-refresh-button");
    expect(markup).toContain("remote-visually-hidden");
    expect(markup).not.toContain(">Library<");
    expect(markup).not.toContain(">idle<");
    expect(markup).not.toContain("<h2>Medienstatus</h2>");
    expect(markup).not.toContain("remote-media-actions");
    expect(markup).not.toContain(`<h3>${de.queue.positionActions}</h3>`);
    expect(markup).not.toContain(`<h3>${de.queue.clipActions}</h3>`);
  });

  it("does not repeat the active clip below the phone queue spotlight", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a"), fakeClip("clip-b"), fakeClip("clip-c")]}
        libraryClips={[fakeClip("clip-a"), fakeClip("clip-b")]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-queue-spotlight");
    expect(markup).toContain("remote-queue-row");
    expect(markup).toContain("clip-b");
    expect(markup).not.toContain("remote-queue-row active");
    expect(markup.match(/remote-queue-play-button/g)).toHaveLength(2);
  });

  it("filters phone playlist rows and exposes previous and next controls", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.mode": "playlist",
        "vj-engine.remote.queue.playlist-search": "club",
      }),
    );

    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[
          fakeClip("clip-a"),
          fakeClip("club-crowd", { title: "Club Crowd" }),
          fakeClip("beach-yoga", { title: "Beach Yoga" }),
        ]}
        libraryClips={[]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain(de.queue.search);
    expect(markup).toContain(de.queue.clearSearch);
    expect(markup).toContain(de.remote.actions.previous);
    expect(markup).toContain(de.remote.actions.next);
    expect(markup).toContain('data-clip-id="club-crowd"');
    expect(markup).not.toContain('data-clip-id="beach-yoga"');
  });

  it("keeps phone playlist and library searches independent", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.mode": "library",
        "vj-engine.remote.queue.playlist-search": "club",
      }),
    );

    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a"), fakeClip("club-crowd")]}
        libraryClips={[
          fakeClip("library-club", { title: "Club Crowd" }),
          fakeClip("library-yoga", { title: "Beach Yoga" }),
        ]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain('data-clip-id="library-club"');
    expect(markup).toContain('data-clip-id="library-yoga"');
    expect(markup).not.toContain(
      de.remote.mediaModeSearchSuffix.replace("{query}", "club"),
    );
  });

  it("highlights fresh playlist rows on the phone", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a"), fakeClip("clip-b"), fakeClip("clip-c")]}
        freshClipIds={new Set(["clip-b"])}
        libraryClips={[fakeClip("clip-a"), fakeClip("clip-b")]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-queue-row remote-queue-row-fresh");
    expect(markup).toContain('data-clip-id="clip-b"');
  });

  it("can mark and remove several phone playlist rows", async () => {
    const removeClips = vi.fn();
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    const container = renderInteractivePanel({
      libraryClips: [fakeClip("clip-a"), fakeClip("clip-b")],
      onQueueNext: vi.fn(),
      onRemoveClips: removeClips,
    });
    const firstCheckbox = container.querySelector(
      `[data-clip-id="clip-b"] input[aria-label="${de.queue.selectClip}"]`,
    );
    const removeButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes(de.queue.removeSelected),
    );

    expect(firstCheckbox).toBeInstanceOf(HTMLInputElement);
    expect(removeButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      (firstCheckbox as HTMLInputElement).click();
      await Promise.resolve();
    });

    await act(async () => {
      (removeButton as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(confirm).toHaveBeenCalledWith(de.queue.removeSelectedConfirm);
    expect(removeClips).toHaveBeenCalledWith(["clip-b"]);
  });

  it("shows linked song hints in the phone library row", () => {
    const markup = renderToStaticMarkup(
      <RemoteLibraryRow
        active={false}
        clip={fakeClip("library-linked", {
          trackIds: ["spotify:track:linked"],
          trackLabels: ["Artist - Track"],
        })}
        isCommandPending={() => false}
        messages={de}
        trackContext={{
          id: "context-linked",
          title: "Track",
          trackId: "spotify:track:linked",
        }}
        onDelete={vi.fn()}
        onPlay={vi.fn()}
        onQueueNext={vi.fn()}
      />,
    );

    expect(markup).toContain(de.library.linkedTracks);
    expect(markup).toContain(de.queue.currentTrackMatch);
    expect(markup).toContain("Artist - Track");
  });

  it("shows preview, play, queue, and delete actions in the phone row", () => {
    const markup = renderToStaticMarkup(
      <RemoteLibraryRow
        active={false}
        clip={fakeClip("library-a")}
        isCommandPending={() => false}
        messages={de}
        onDelete={vi.fn()}
        onPlay={vi.fn()}
        onQueueNext={vi.fn()}
      />,
    );

    expect(markup).toContain(de.library.previewClip);
    expect(markup).toContain(de.library.playNow);
    expect(markup).toContain(de.library.addToQueue);
    expect(markup).toContain(de.library.deleteClip);
    expect(markup).toContain(`${de.queue.originalDuration} 2:00`);
    expect(markup).toContain(`${de.library.liveSlot} max. 45s`);
    expect(markup).toContain(`aria-label="${de.library.previewClip}"`);
    expect(markup).toContain(`aria-label="${de.library.playNow}"`);
    expect(markup).toContain(`aria-label="${de.library.addToQueue}"`);
    expect(markup).toContain(`aria-label="${de.queue.deleteFromLibrary}"`);
    expect(markup).toContain('data-clip-id="library-a"');
    expect(markup.match(/remote-library-action-label/g)).toHaveLength(4);
    expect(markup).toContain('class="danger"');
    expect(markup).toContain(de.queue.deleteFromLibrary);
  });

  it("labels phone playlist segment duration separately from original duration", () => {
    const clip = fakeClip("segment-a", {
      assetDurationSeconds: 302,
      durationSeconds: 8,
      providerId: "ai-google",
      segmentId: "segment-a-0001",
    });
    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={clip}
        activeClipId="segment-a"
        clips={[clip, fakeClip("clip-b")]}
        libraryClips={[clip, fakeClip("clip-b")]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain(`${de.queue.liveSegment} 8s`);
    expect(markup).toContain(`${de.queue.originalDuration} 5:02`);
    expect(markup).toContain("Google KI");
    expect(markup).not.toContain("Google AI");
  });

  it("shows direct filter chips instead of a folder select in phone library", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.filter": "ai",
        "vj-engine.remote.queue.mode": "library",
      }),
    );

    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a"), fakeClip("clip-b")]}
        libraryClips={[
          fakeClip("clip-a"),
          fakeClip("clip-b", { providerId: "ai-google" }),
        ]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-library-filters");
    expect(markup).toContain("remote-media-mode-header");
    expect(markup).toContain("remote-library-filter-summary");
    expect(markup).toContain(
      de.remote.mediaModeDetails.library
        .replace("{count}", "1")
        .replace("{filter}", de.library.folders.ai),
    );
    expect(markup).toContain(`1 Clip · ${de.library.folders.ai}`);
    expect(markup).toContain(de.library.folders.ready);
    expect(markup).toContain(de.library.folders.ai);
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).not.toContain("<select");
  });

  it("labels media status as discovery instead of search", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a")]}
        libraryClips={[fakeClip("clip-a")]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain(de.remote.discovery);
    expect(de.remote.discovery).toBe("Discovery");
  });

  it("shows a clear action and neutral empty copy for phone search", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.filter": "ready",
        "vj-engine.remote.queue.mode": "library",
        "vj-engine.remote.queue.library-search": "keine-treffer",
      }),
    );

    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a")]}
        libraryClips={[fakeClip("clip-a")]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-library-clear-search");
    expect(markup).toContain(`aria-label="${de.library.clearSearch}"`);
    expect(markup).toContain(
      de.remote.mediaModeSearchSuffix.replace("{query}", "keine-treffer"),
    );
    expect(markup).toContain(`0 Clips · ${de.library.folders.ready}`);
    expect(markup).toContain(de.library.noClips);
    expect(markup).not.toContain("Keine Clips in diesem Ordner.");
  });

  it("shows a reset action when phone library filters hide clips", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.filter": "review",
        "vj-engine.remote.queue.mode": "library",
        "vj-engine.remote.queue.library-search": "club",
      }),
    );

    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("ready-a")}
        activeClipId="ready-a"
        clips={[fakeClip("ready-a")]}
        libraryClips={[
          fakeClip("ready-a"),
          fakeClip("club-review", {
            tags: ["needs-review", "test-pattern"],
          }),
        ]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-library-reset-filters");
    expect(markup).toContain(de.library.resetFilters);
    expect(markup).toContain(`1 Clip · ${de.library.folders.review}`);
    expect(markup).toContain(
      de.remote.mediaModeSearchSuffix.replace("{query}", "club"),
    );
  });

  it("resets stale phone library filters back to ready clips", async () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.filter": "review",
        "vj-engine.remote.queue.mode": "library",
        "vj-engine.remote.queue.library-search": "club",
      }),
    );
    const container = renderInteractivePanel({
      libraryClips: [
        fakeClip("ready-a"),
        fakeClip("club-review", {
          tags: ["needs-review", "test-pattern"],
        }),
      ],
      onQueueNext: vi.fn(),
    });
    const resetButton = container.querySelector(
      ".remote-library-reset-filters",
    );

    expect(container.textContent).toContain("club-review");
    expect(container.textContent).toContain(de.library.resetFilters);
    expect(resetButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      (resetButton as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(container.textContent).toContain(de.library.folders.ready);
    expect(container.textContent).toContain("ready-a");
    expect(container.textContent).not.toContain("club-review");
    expect(container.textContent).not.toContain("Suche: club");
  });

  it("defaults phone library to autopilot-ready clips", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.mode": "library",
      }),
    );

    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("ready-a")}
        activeClipId="ready-a"
        clips={[fakeClip("ready-a")]}
        libraryClips={[
          fakeClip("ready-a"),
          fakeClip("review-a", {
            tags: ["needs-review", "slideshow-montage"],
          }),
          fakeClip("stock-a", {
            tags: ["needs-review", "stock-footage"],
          }),
          fakeClip("sea-a", {
            tags: ["needs-review", "off-theme"],
          }),
        ]}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain(de.library.folders.ready);
    expect(markup).toContain("ready-a");
    expect(markup).not.toContain("review-a");
    expect(markup).not.toContain("stock-a");
    expect(markup).not.toContain("sea-a");
  });

  it("allows phone library metadata to wrap instead of clipping", () => {
    const longTitle =
      "Sehr langer Club-Clip mit vielen tanzenden Menschen und Kamerafahrt";
    const markup = renderToStaticMarkup(
      <RemoteLibraryRow
        active={false}
        clip={fakeClip("library-meta", { title: longTitle })}
        isCommandPending={() => false}
        messages={de}
        onDelete={vi.fn()}
        onPlay={vi.fn()}
        onQueueNext={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-library-meta");
    expect(markup).toContain("remote-library-title");
    expect(markup).toContain(`title="${longTitle}"`);
  });

  it("explains review reasons in the phone library row", () => {
    const markup = renderToStaticMarkup(
      <RemoteLibraryRow
        active={false}
        clip={fakeClip("review-a", {
          qualityScore: 0.18,
          tags: ["needs-review", "test-pattern"],
        })}
        isCommandPending={() => false}
        messages={de}
        onDelete={vi.fn()}
        onPlay={vi.fn()}
        onQueueNext={vi.fn()}
      />,
    );

    expect(markup).toContain(de.library.review.title);
    expect(markup).toContain(de.library.review.reasons.testPattern);
    expect(markup).toContain(de.library.review.autoExcluded);
    expect(markup).toContain("remote-review-badge");
  });

  it("shows pending play-next AI jobs above the phone playlist", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a")]}
        libraryClips={[fakeClip("clip-a")]}
        messages={de}
        pendingAiJobs={[fakeAiJob()]}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={vi.fn()}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-queue-row-pending");
    expect(markup).toContain("AI Crowd");
    expect(markup).toContain(de.operations.aiPlayNext);
    expect(markup).toContain(de.operations.status.running);
  });

  it("switches from phone library to playlist after queueing a clip", async () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "vj-engine.remote.queue.mode": "library",
      }),
    );
    const queueNext = vi.fn().mockResolvedValue(true);
    const container = renderInteractivePanel({
      libraryClips: [fakeClip("clip-a"), fakeClip("library-a")],
      onQueueNext: queueNext,
    });
    const queueButton = container.querySelector(
      `[data-clip-id="library-a"] button[aria-label="${de.library.addToQueue}"]`,
    );

    expect(container.textContent).toContain(de.library.title);
    expect(queueButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      (queueButton as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(queueNext).toHaveBeenCalledWith("library-a");
    expect(container.textContent).toContain(de.queue.nowPlaying);
    expect(container.textContent).toContain(de.queue.upNext);
  });
});

function renderInteractivePanel({
  libraryClips,
  onQueueNext,
  onRemoveClips = vi.fn(),
}: {
  libraryClips: MediaClip[];
  onQueueNext: (clipId: string) => Promise<boolean>;
  onRemoveClips?: (clipIds: string[]) => void;
}): HTMLDivElement {
  mountedContainer = document.createElement("div");
  document.body.append(mountedContainer);
  mountedRoot = createRoot(mountedContainer);

  act(() => {
    mountedRoot?.render(
      <RemoteQueuePanel
        activeClip={fakeClip("clip-a")}
        activeClipId="clip-a"
        clips={[fakeClip("clip-a"), fakeClip("clip-b")]}
        libraryClips={libraryClips}
        messages={de}
        playerState={fakePlayerState()}
        isCommandPending={() => false}
        onMoveClip={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueNext={onQueueNext}
        onRefreshLibrary={vi.fn()}
        onRemoveClip={vi.fn()}
        onRemoveClips={onRemoveClips}
      />,
    );
  });

  return mountedContainer;
}

function fakeClip(id: string, patch: Partial<MediaClip> = {}): MediaClip {
  return {
    durationSeconds: 120,
    id,
    providerId: "youtube",
    posterSrc: `/media/${id}.jpg`,
    source: "provider",
    src: `/media/${id}.mp4`,
    title: id,
    ...patch,
  };
}

function fakePlayerState(): PlayerState {
  return {
    controls: {
      libraryStatus: {
        activeSource: "library",
        discoveryStatus: "idle",
      },
    },
    playlist: [fakeClip("clip-a"), fakeClip("clip-b")],
  } as unknown as PlayerState;
}

function fakeAiJob(): AiVideoJobStatus {
  return {
    aspectRatio: "16:9",
    createdAt: "2026-07-04T10:00:00.000Z",
    estimatedCostUsd: 0.8,
    id: "aivideo_1",
    mock: false,
    model: "gemini-omni-flash-preview",
    playNext: true,
    prompt: "Crowd dancing",
    providerId: "ai-google",
    seconds: 8,
    source: "manual",
    status: "running",
    title: "AI Crowd",
  };
}

function fakeStorage(seed: Record<string, string>): Storage {
  const items = { ...seed };

  return {
    clear: vi.fn(),
    getItem: vi.fn((key: string) => items[key] ?? null),
    key: vi.fn(),
    length: Object.keys(items).length,
    removeItem: vi.fn((key: string) => {
      delete items[key];
    }),
    setItem: vi.fn((key: string, value: string) => {
      items[key] = value;
    }),
  };
}
