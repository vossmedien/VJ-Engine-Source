import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import type { MediaClip } from "../lib/player";
import { createInitialPlayerState } from "../lib/player";
import { LibraryPanel } from "./LibraryPanel";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;
let closePreviewShortcut: (() => void) | null = null;
const originalVjEngine = window.vjEngine;

describe("LibraryPanel", () => {
  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    closePreviewShortcut = null;
    window.vjEngine = originalVjEngine;
  });

  it("shows structured clip metadata and a compact folder control", () => {
    const markup = renderToStaticMarkup(
      <LibraryPanel
        clips={[clip()]}
        locale="de"
        messages={de}
        playerState={createInitialPlayerState([clip()])}
        refreshLibrary={vi.fn()}
        onActionFeedback={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueClip={vi.fn()}
        onQueueClips={vi.fn()}
      />,
    );

    expect(markup).toContain(de.library.queueFolder);
    expect(markup).toContain(de.library.queueSelected);
    expect(markup).toContain(de.library.selectClip);
    expect(markup).toContain("library-clip-meta-grid");
    expect(markup).toContain("library-clip-thumb");
    expect(markup).toContain("library-thumb-popover");
    expect(markup).toContain("/media/asset-library-render-thumb.jpg");
    expect(markup).not.toContain("/media/asset-library-render.jpg");
    expect(markup).toContain('loading="lazy"');
    expect(markup).toContain("library-track-links");
    expect(markup).toContain("library-meta-item");
    expect(markup).toContain(de.library.provider);
    expect(markup).toContain(de.library.duration);
    expect(markup).toContain("Originaldauer");
    expect(markup).toContain("2:04");
    expect(markup).toContain(de.library.liveSlot);
    expect(markup).toContain("max. 45s");
    expect(markup).toContain(de.library.createdAt);
    expect(markup).toContain("04.07.26");
    expect(markup).toContain(de.library.linkedTracks);
    expect(markup).toContain("Track Render");
    expect(markup).toContain("DJ Render");
    expect(markup).toContain("library-track-primary");
    expect(markup).toContain("library-folder-menu");
    expect(markup).toContain("library-clip-management");
    expect(markup).toContain("library-folder-select");
    expect(markup).toContain(de.library.moveToFolder);
    expect(markup).toContain(de.library.previewClip);
    expect(markup).toContain('data-clip-id="asset-library-render"');
    expect(markup).toContain('data-asset-id="asset-library-render"');
  });

  it("labels clips linked to the current track with song context", () => {
    const playerState = createInitialPlayerState([clip()]);

    playerState.controls.trackContext = {
      artist: "Apsilon",
      id: "context-track",
      title: "Leben ist Therapie",
      trackId: "spotify:track:library-track-render",
    };

    const markup = renderToStaticMarkup(
      <LibraryPanel
        clips={[clip()]}
        locale="de"
        messages={de}
        playerState={playerState}
        refreshLibrary={vi.fn()}
        onActionFeedback={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueClip={vi.fn()}
        onQueueClips={vi.fn()}
      />,
    );

    expect(markup).toContain(de.queue.currentTrackMatch);
    expect(markup).toContain("Apsilon - Leben ist Therapie");
  });

  it("queues a selected library batch without playlist duplicates", async () => {
    const queued = vi.fn();
    const existingClip = clip();
    const newClip = clip({
      assetId: "asset-library-second",
      id: "asset-library-second",
      title: "Zweiter Bibliotheksclip mit Thumbnail",
    });
    const container = renderInteractiveLibrary({
      clips: [existingClip, newClip],
      onQueueClips: queued,
      playlist: [existingClip],
    });

    await clickButton(container, de.library.selectVisible);
    await clickButton(container, de.library.queueSelected);

    expect(queued).toHaveBeenCalledWith([newClip]);
  });

  it("queues the whole active library folder through the batch action", async () => {
    const queued = vi.fn();
    const firstClip = clip();
    const secondClip = clip({
      assetId: "asset-library-second",
      id: "asset-library-second",
      title: "Zweiter Bibliotheksclip mit Thumbnail",
    });
    const container = renderInteractiveLibrary({
      clips: [firstClip, secondClip],
      onQueueClips: queued,
      playlist: [],
    });

    await clickButton(container, de.library.queueFolder);

    expect(queued).toHaveBeenCalledWith([firstClip, secondClip]);
  });

  it("filters desktop library clips and clears the search", async () => {
    const firstClip = clip({ title: "Club Crowd Clip" });
    const secondClip = clip({
      assetId: "asset-library-yoga",
      id: "asset-library-yoga",
      title: "Yoga Flow Clip",
    });
    const container = renderInteractiveLibrary({
      clips: [firstClip, secondClip],
      onQueueClips: vi.fn(),
      playlist: [],
    });
    const input = container.querySelector(
      `input[aria-label="${de.library.search}"]`,
    );

    expect(input).toBeInstanceOf(HTMLInputElement);

    await act(async () => {
      setInputValue(input as HTMLInputElement, "yoga");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Yoga Flow Clip");
    expect(container.textContent).not.toContain("Club Crowd Clip");

    await clickButtonByLabel(container, de.library.clearSearch);

    expect(container.textContent).toContain("Yoga Flow Clip");
    expect(container.textContent).toContain("Club Crowd Clip");
  });

  it("closes an open video preview through the Electron close shortcut", async () => {
    window.vjEngine = {
      listLibraryFolders: vi.fn(async () => []),
      onClosePreviewShortcut: vi.fn((callback) => {
        closePreviewShortcut = callback;
        return () => {
          closePreviewShortcut = null;
        };
      }),
    } as unknown as NonNullable<Window["vjEngine"]>;
    const container = renderInteractiveLibrary({
      clips: [clip()],
      onQueueClips: vi.fn(),
      playlist: [],
    });

    await clickButton(container, de.library.previewClip);
    expect(
      container.querySelector(".library-clip-preview video"),
    ).not.toBeNull();
    expect(closePreviewShortcut).not.toBeNull();

    await act(async () => {
      closePreviewShortcut?.();
      await Promise.resolve();
    });

    expect(container.querySelector(".library-clip-preview")).toBeNull();
  });
});

function renderInteractiveLibrary({
  clips,
  onQueueClips,
  playlist,
}: {
  clips: MediaClip[];
  onQueueClips: (clips: MediaClip[]) => void;
  playlist: MediaClip[];
}): HTMLDivElement {
  mountedContainer = document.createElement("div");
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);

  act(() => {
    mountedRoot?.render(
      <LibraryPanel
        clips={clips}
        locale="de"
        messages={de}
        playerState={createInitialPlayerState(playlist)}
        refreshLibrary={vi.fn()}
        onActionFeedback={vi.fn()}
        onPlayClip={vi.fn()}
        onQueueClip={vi.fn()}
        onQueueClips={onQueueClips}
      />,
    );
  });

  return mountedContainer;
}

async function clickButton(
  container: HTMLDivElement,
  text: string,
): Promise<void> {
  const button = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(text),
  );

  expect(button).toBeInstanceOf(HTMLButtonElement);

  await act(async () => {
    (button as HTMLButtonElement).click();
    await Promise.resolve();
  });
}

async function clickButtonByLabel(
  container: HTMLDivElement,
  label: string,
): Promise<void> {
  const button = container.querySelector(`button[aria-label="${label}"]`);

  expect(button).toBeInstanceOf(HTMLButtonElement);

  await act(async () => {
    (button as HTMLButtonElement).click();
    await Promise.resolve();
  });
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;

  setter?.call(input, value);
}

function clip(patch: Partial<MediaClip> = {}): MediaClip {
  return {
    assetId: "asset-library-render",
    createdAt: "2026-07-04T10:20:00.000Z",
    durationSeconds: 124,
    id: "asset-library-render",
    providerId: "youtube",
    posterSrc: "/media/asset-library-render.jpg",
    thumbnailSrc: "/media/asset-library-render-thumb.jpg",
    source: "provider",
    src: "/media/asset-library-render.mp4",
    title: "Sehr langer Bibliotheksclip mit erkennbarer Meta-Zeile",
    trackIds: ["spotify:track:library-track-render"],
    trackLabels: ["DJ Render - Track Render"],
    ...patch,
  };
}
