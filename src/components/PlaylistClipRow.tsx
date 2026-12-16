import { Eye, GripVertical, ImageOff, Trash2 } from "lucide-react";
import type { DragEvent } from "react";
import type { Messages } from "../i18n";
import type { LayerKey, MediaClip, SchedulerTrackContext } from "../lib/player";
import {
  liveSlotDurationLabel,
  originalDurationSuffix,
} from "./clipDurationLabels";
import { providerDisplayLabel } from "./providerDisplayLabel";

export type PlaylistDropTarget = {
  clipId: string;
  placement: "after" | "before";
};

type PlaylistClipRowProps = {
  clip: MediaClip;
  deckLabels: Record<LayerKey, string>;
  draggedClipId: string | null;
  dropTarget: PlaylistDropTarget | null;
  fresh?: boolean;
  messages: Messages;
  nextClipId: string | null;
  previewPlacement?: "above" | "below";
  selected: boolean;
  selectedForBatch: boolean;
  trackContext: SchedulerTrackContext | null;
  onAssign: (layer: LayerKey) => void;
  onDragEnd: () => void;
  onDragStart: (clipId: string) => void;
  onDropTarget: (target: PlaylistDropTarget | null) => void;
  onRemove: () => void;
  onReorder: (clipId: string, beforeClipId: string | null) => void;
  onSelect: () => void;
  onToggleSelected: () => void;
};

export function PlaylistClipRow({
  clip,
  deckLabels,
  draggedClipId,
  dropTarget,
  fresh = false,
  messages,
  nextClipId,
  previewPlacement = "above",
  selected,
  selectedForBatch,
  trackContext,
  onAssign,
  onDragEnd,
  onDragStart,
  onDropTarget,
  onRemove,
  onReorder,
  onSelect,
  onToggleSelected,
}: PlaylistClipRowProps) {
  const thumbnailSrc = clip.thumbnailSrc ?? clip.posterSrc;
  const className = [
    "clip-row",
    "clip-row-draggable",
    selected ? "selected" : "",
    fresh ? "clip-row-fresh" : "",
    draggedClipId === clip.id ? "dragging" : "",
    dropTarget?.clipId === clip.id ? `drop-${dropTarget.placement}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const updateDropTarget = (event: DragEvent<HTMLDivElement>) => {
    if (!draggedClipId || draggedClipId === clip.id) {
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const placement =
      event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";

    event.preventDefault();
    onDropTarget({ clipId: clip.id, placement });
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();

    if (!draggedClipId || !dropTarget || dropTarget.clipId !== clip.id) {
      onDropTarget(null);
      return;
    }

    const beforeClipId =
      dropTarget.placement === "before" ? clip.id : nextClipId;

    onReorder(draggedClipId, beforeClipId);
    onDropTarget(null);
    onDragEnd();
  };

  return (
    <div
      className={className}
      onDragLeave={() => onDropTarget(null)}
      onDragOver={updateDropTarget}
      onDrop={handleDrop}
    >
      <label className="clip-row-select" title={messages.queue.selectClip}>
        <input
          aria-label={messages.queue.selectClip}
          checked={selectedForBatch}
          type="checkbox"
          onChange={onToggleSelected}
        />
      </label>
      <button
        aria-label={messages.queue.dragHandle}
        className="clip-drag-handle"
        draggable
        title={messages.queue.dragHandle}
        type="button"
        onDragEnd={onDragEnd}
        onDragStart={() => onDragStart(clip.id)}
      >
        <GripVertical size={15} />
      </button>
      <span className="clip-row-thumb" aria-hidden="true">
        {thumbnailSrc ? (
          <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
        ) : (
          <ImageOff size={16} />
        )}
      </span>
      <button className="clip-select-button" type="button" onClick={onSelect}>
        <strong>{clip.title}</strong>
        <span>{clipMetaLabel(clip, messages, trackContext)}</span>
      </button>
      <span className={`clip-preview clip-preview-${previewPlacement}`}>
        <button
          aria-label={messages.queue.preview}
          title={messages.queue.preview}
          type="button"
        >
          <Eye size={14} />
        </button>
        <span className="clip-preview-popover" role="tooltip">
          {thumbnailSrc ? (
            <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
          ) : (
            <span>
              <ImageOff size={16} />
              {messages.queue.previewUnavailable}
            </span>
          )}
        </span>
      </span>
      <div className="clip-actions">
        <button
          aria-label={deckLabels.A}
          title={deckLabels.A}
          type="button"
          onClick={() => onAssign("A")}
        >
          A
        </button>
        <button
          aria-label={deckLabels.B}
          title={deckLabels.B}
          type="button"
          onClick={() => onAssign("B")}
        >
          B
        </button>
        <button
          aria-label={messages.queue.remove}
          className="clip-remove-button"
          title={messages.queue.remove}
          type="button"
          onClick={onRemove}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

export function PendingAiClipRow({
  job,
  messages,
}: {
  job: AiVideoJobStatus;
  messages: Messages;
}) {
  return (
    <div className="clip-row clip-row-pending">
      <span>
        <strong>{job.title ?? messages.operations.aiGenerate}</strong>
        <em>
          {messages.operations.status[job.status]} ·{" "}
          {messages.operations.aiPlayNext}
        </em>
      </span>
      <div className="clip-actions">
        <button type="button" disabled>
          {Math.round(job.estimatedCostUsd * 100) / 100}$
        </button>
      </div>
    </div>
  );
}

function clipMetaLabel(
  clip: MediaClip,
  messages: Messages,
  trackContext: SchedulerTrackContext | null,
): string {
  const liveDuration = liveSlotDurationLabel(clip, messages);
  const trackLabel = clipMatchesTrack(clip, trackContext)
    ? `${messages.queue.currentTrackMatch} · `
    : "";

  return `${trackLabel}${clipSourceLabel(clip, messages)} · ${liveDuration}${originalDurationSuffix(
    clip,
    messages,
  )}`;
}

function clipSourceLabel(clip: MediaClip, messages: Messages): string {
  if (clip.providerId) {
    return providerDisplayLabel(clip.providerId, messages);
  }

  if (clip.source === "local-demo") {
    return messages.queue.source.demo;
  }

  return messages.queue.source.library;
}

function clipMatchesTrack(
  clip: MediaClip,
  trackContext: SchedulerTrackContext | null,
): boolean {
  if (!trackContext || !clip.trackIds?.length) {
    return false;
  }

  const contextTrackIds = new Set(
    [trackContext.trackId, trackContext.id].filter((value): value is string =>
      Boolean(value),
    ),
  );

  return clip.trackIds.some((trackId) => contextTrackIds.has(trackId));
}
