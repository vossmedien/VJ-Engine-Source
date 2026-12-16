import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import type { MediaClip } from "../lib/player";
import { PlaylistClipRow } from "./PlaylistClipRow";

describe("PlaylistClipRow", () => {
  it("labels live slot duration separately from the original asset duration", () => {
    const markup = renderToStaticMarkup(
      <PlaylistClipRow
        clip={clip()}
        deckLabels={{
          A: de.controls.fadeToA,
          B: de.controls.fadeToB,
        }}
        draggedClipId={null}
        dropTarget={null}
        messages={de}
        nextClipId={null}
        selected={false}
        selectedForBatch={false}
        trackContext={null}
        onAssign={vi.fn()}
        onDragEnd={vi.fn()}
        onDragStart={vi.fn()}
        onDropTarget={vi.fn()}
        onRemove={vi.fn()}
        onReorder={vi.fn()}
        onSelect={vi.fn()}
        onToggleSelected={vi.fn()}
      />,
    );

    expect(markup).toContain(`${de.queue.liveSegment} 8s`);
    expect(markup).toContain(`${de.queue.originalDuration} 5:02`);
    expect(markup).toContain("YouTube");
    expect(markup).toContain("clip-row-thumb");
    expect(markup).toContain("/media/asset-playlist-render-thumb.jpg");
    expect(markup).not.toContain("/media/asset-playlist-render.jpg");
    expect(markup).toContain('loading="lazy"');
  });

  it("marks playlist clips linked to the current track", () => {
    const markup = renderToStaticMarkup(
      <PlaylistClipRow
        clip={{
          ...clip(),
          trackIds: ["spotify:track:linked"],
        }}
        deckLabels={{
          A: de.controls.fadeToA,
          B: de.controls.fadeToB,
        }}
        draggedClipId={null}
        dropTarget={null}
        messages={de}
        nextClipId={null}
        selected={false}
        selectedForBatch={false}
        trackContext={{
          id: "context-linked",
          title: "Linked Track",
          trackId: "spotify:track:linked",
        }}
        onAssign={vi.fn()}
        onDragEnd={vi.fn()}
        onDragStart={vi.fn()}
        onDropTarget={vi.fn()}
        onRemove={vi.fn()}
        onReorder={vi.fn()}
        onSelect={vi.fn()}
        onToggleSelected={vi.fn()}
      />,
    );

    expect(markup).toContain(de.queue.currentTrackMatch);
  });

  it("can open the poster preview below top playlist rows", () => {
    const markup = renderToStaticMarkup(
      <PlaylistClipRow
        clip={clip()}
        deckLabels={{
          A: de.controls.fadeToA,
          B: de.controls.fadeToB,
        }}
        draggedClipId={null}
        dropTarget={null}
        messages={de}
        nextClipId={null}
        previewPlacement="below"
        selected={false}
        selectedForBatch={false}
        trackContext={null}
        onAssign={vi.fn()}
        onDragEnd={vi.fn()}
        onDragStart={vi.fn()}
        onDropTarget={vi.fn()}
        onRemove={vi.fn()}
        onReorder={vi.fn()}
        onSelect={vi.fn()}
        onToggleSelected={vi.fn()}
      />,
    );

    expect(markup).toContain("clip-preview-below");
  });

  it("marks freshly added playlist clips", () => {
    const markup = renderToStaticMarkup(
      <PlaylistClipRow
        clip={clip()}
        deckLabels={{
          A: de.controls.fadeToA,
          B: de.controls.fadeToB,
        }}
        draggedClipId={null}
        dropTarget={null}
        fresh
        messages={de}
        nextClipId={null}
        selected={false}
        selectedForBatch={false}
        trackContext={null}
        onAssign={vi.fn()}
        onDragEnd={vi.fn()}
        onDragStart={vi.fn()}
        onDropTarget={vi.fn()}
        onRemove={vi.fn()}
        onReorder={vi.fn()}
        onSelect={vi.fn()}
        onToggleSelected={vi.fn()}
      />,
    );

    expect(markup).toContain("clip-row-fresh");
  });

  it("renders a batch selection checkbox", () => {
    const markup = renderToStaticMarkup(
      <PlaylistClipRow
        clip={clip()}
        deckLabels={{
          A: de.controls.fadeToA,
          B: de.controls.fadeToB,
        }}
        draggedClipId={null}
        dropTarget={null}
        messages={de}
        nextClipId={null}
        selected={false}
        selectedForBatch
        trackContext={null}
        onAssign={vi.fn()}
        onDragEnd={vi.fn()}
        onDragStart={vi.fn()}
        onDropTarget={vi.fn()}
        onRemove={vi.fn()}
        onReorder={vi.fn()}
        onSelect={vi.fn()}
        onToggleSelected={vi.fn()}
      />,
    );

    expect(markup).toContain("clip-row-select");
    expect(markup).toContain(`aria-label="${de.queue.selectClip}"`);
    expect(markup).toContain("checked");
  });
});

function clip(): MediaClip {
  return {
    assetDurationSeconds: 302,
    assetId: "asset-playlist-render",
    durationSeconds: 8,
    id: "asset-playlist-render:seg:001",
    providerId: "youtube",
    segmentId: "001",
    source: "provider",
    src: "/media/asset-playlist-render.mp4",
    posterSrc: "/media/asset-playlist-render.jpg",
    thumbnailSrc: "/media/asset-playlist-render-thumb.jpg",
    title: "Langer Club-Clip · 0:00-0:08",
  };
}
