import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useElectronLibrarySubscription } from "./hooks/useElectronLibrarySubscription";
import type { MediaClip } from "./lib/player";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("App library synchronization", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    delete window.vjEngine;
  });

  it("updates the library when the main process pushes remote changes", async () => {
    const initialClip = clip("asset-a", "Initial Library Clip");
    const replacementClip = clip("asset-b", "Remote Library Clip");
    let pushLibraryAssets: ((clips: unknown) => void) | null = null;
    window.vjEngine = {
      onLibraryAssets: (callback) => {
        pushLibraryAssets = callback;
        return () => undefined;
      },
    } as NonNullable<Window["vjEngine"]>;

    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(<LibraryHarness initialClip={initialClip} />);
    });
    expect(libraryClipTitles(mountedContainer)).toEqual([
      "Initial Library Clip",
    ]);

    await act(async () => {
      pushLibraryAssets?.([replacementClip]);
    });
    expect(libraryClipTitles(mountedContainer)).toEqual([
      "Remote Library Clip",
    ]);
  });
});

function LibraryHarness({ initialClip }: { initialClip: MediaClip }) {
  const [libraryClips, setLibraryClips] = useState([initialClip]);
  useElectronLibrarySubscription(setLibraryClips);

  return (
    <ul>
      {libraryClips.map((libraryClip) => (
        <li key={libraryClip.id}>{libraryClip.title}</li>
      ))}
    </ul>
  );
}

function clip(id: string, title: string): MediaClip {
  return {
    durationSeconds: 8,
    id,
    assetId: id,
    providerId: "local-folder",
    source: "provider",
    src: `media://${id}/proxy`,
    title,
  };
}

function libraryClipTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("li")).map(
    (element) => element.textContent ?? "",
  );
}

function reactActEnvironment(): { IS_REACT_ACT_ENVIRONMENT?: boolean } {
  return globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
}
