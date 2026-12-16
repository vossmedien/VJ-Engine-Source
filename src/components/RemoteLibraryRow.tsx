import { Check, Eye, ListPlus, Music, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Messages } from "../i18n";
import type { MediaClip, SchedulerTrackContext } from "../lib/player";
import {
  clipIsAutoExcludedFromPlaylist,
  clipReviewReasonLabels,
} from "./clipReview";
import {
  libraryLiveSlotLabel,
  originalDurationLabel,
} from "./clipDurationLabels";
import { providerDisplayLabel } from "./providerDisplayLabel";

export function RemoteLibraryRow({
  active,
  clip,
  isCommandPending,
  messages,
  trackContext = null,
  onAcceptReview,
  onDelete,
  onEditTrackLinks,
  onPlay,
  onQueueNext,
}: {
  active: boolean;
  clip: MediaClip;
  isCommandPending: (command: Record<string, unknown>) => boolean;
  messages: Messages;
  trackContext?: SchedulerTrackContext | null;
  onAcceptReview?: () => void;
  onDelete: () => void;
  onEditTrackLinks?: () => void;
  onPlay: () => void;
  onQueueNext: () => void;
}) {
  const reviewReasons = clipReviewReasonLabels(clip, messages);
  const autoExcluded = clipIsAutoExcludedFromPlaylist(clip);
  const canAcceptReview =
    Boolean(onAcceptReview) && (reviewReasons.length > 0 || autoExcluded);
  const [previewOpen, setPreviewOpen] = useState(false);
  const canPreview = Boolean(clip.src);

  return (
    <article
      className={active ? "remote-library-row active" : "remote-library-row"}
      data-asset-id={clip.assetId ?? ""}
      data-clip-id={clip.id}
    >
      <RemoteClipPoster clip={clip} />
      <div className="remote-queue-main">
        <strong className="remote-library-title" title={clip.title}>
          {clip.title}
        </strong>
        <span className="remote-library-meta">
          {active
            ? `${messages.queue.active} · ${libraryClipMetaLabel(
                clip,
                messages,
              )}`
            : libraryClipMetaLabel(clip, messages)}
        </span>
        <RemoteLibraryTrackLinks
          clip={clip}
          messages={messages}
          trackContext={trackContext}
        />
        {reviewReasons.length ? (
          <div
            aria-label={messages.library.review.title}
            className="remote-review-badges"
          >
            <span className="remote-review-badge remote-review-badge-title">
              {messages.library.review.title}
            </span>
            {reviewReasons.map((reason) => (
              <span className="remote-review-badge" key={reason}>
                {reason}
              </span>
            ))}
            {autoExcluded ? (
              <span className="remote-review-badge remote-review-badge-muted">
                {messages.library.review.autoExcluded}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="remote-library-actions">
        <button
          aria-label={messages.library.previewClip}
          className={previewOpen ? "active" : ""}
          disabled={!canPreview}
          title={
            canPreview
              ? messages.library.previewClip
              : messages.library.previewUnavailable
          }
          type="button"
          onClick={() => setPreviewOpen((current) => !current)}
        >
          <Eye size={15} />
          <span className="remote-library-action-label">
            {previewOpen
              ? messages.library.closePreview
              : messages.library.previewClip}
          </span>
        </button>
        <button
          aria-label={messages.library.playNow}
          disabled={isCommandPending({
            command: "play-clip",
            clipId: clip.id,
          })}
          title={messages.library.playNow}
          type="button"
          onClick={onPlay}
        >
          <Play size={15} />
          <span className="remote-library-action-label">
            {messages.library.playNow}
          </span>
        </button>
        <button
          aria-label={messages.library.addToQueue}
          disabled={isCommandPending({
            command: "queue-next",
            clipId: clip.id,
          })}
          title={messages.library.addToQueue}
          type="button"
          onClick={onQueueNext}
        >
          <ListPlus size={15} />
          <span className="remote-library-action-label">
            {messages.library.addToQueue}
          </span>
        </button>
        {canAcceptReview ? (
          <button
            aria-label={messages.library.review.accept}
            disabled={isCommandPending({
              assetId: clip.assetId ?? "",
              command: "accept-library-review",
            })}
            title={messages.library.review.accept}
            type="button"
            onClick={onAcceptReview}
          >
            <Check size={15} />
            <span className="remote-library-action-label">
              {messages.library.review.accept}
            </span>
          </button>
        ) : null}
        {onEditTrackLinks ? (
          <button
            aria-label={messages.operations.editTrackLinks}
            title={messages.operations.editTrackLinks}
            type="button"
            onClick={onEditTrackLinks}
          >
            <Music size={15} />
            <span className="remote-library-action-label">
              {messages.operations.editTrackLinks}
            </span>
          </button>
        ) : null}
        <button
          aria-label={messages.queue.deleteFromLibrary}
          className="danger"
          disabled={isCommandPending({
            assetId: clip.assetId ?? "",
            command: "delete-library-asset",
          })}
          type="button"
          onClick={onDelete}
          title={messages.queue.deleteFromLibrary}
        >
          <Trash2 size={15} />
          <span className="remote-library-action-label">
            {messages.library.deleteClip}
          </span>
        </button>
      </div>
      {previewOpen ? (
        <div className="remote-library-preview">
          <video
            controls
            muted
            playsInline
            poster={clip.posterSrc}
            preload="metadata"
            src={clip.src}
          />
        </div>
      ) : null}
    </article>
  );
}

function RemoteClipPoster({ clip }: { clip: MediaClip | null }) {
  const thumbnailSrc = clip?.thumbnailSrc ?? clip?.posterSrc;

  return (
    <span className="remote-queue-poster">
      {thumbnailSrc ? (
        <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
      ) : null}
    </span>
  );
}

function RemoteLibraryTrackLinks({
  clip,
  messages,
  trackContext,
}: {
  clip: MediaClip;
  messages: Messages;
  trackContext: SchedulerTrackContext | null;
}) {
  const currentMatch = clipMatchesTrack(clip, trackContext);
  const items = trackLinkItems(clip);
  const visibleItems = items.slice(0, 2);
  const remaining = Math.max(0, items.length - visibleItems.length);

  return (
    <div
      className={
        currentMatch
          ? "remote-library-track-links current-track"
          : "remote-library-track-links"
      }
    >
      <span>
        <Music size={13} />
        {messages.library.linkedTracks}
      </span>
      <strong>
        {currentMatch ? `${messages.queue.currentTrackMatch} · ` : ""}
        {visibleItems.length
          ? visibleItems.join(", ")
          : messages.library.noLinkedTracks}
        {remaining ? ` +${remaining}` : ""}
      </strong>
    </div>
  );
}

function libraryClipMetaLabel(clip: MediaClip, messages: Messages): string {
  const originalDuration = originalDurationLabel(
    clip.durationSeconds,
    messages,
  );
  const liveSlot = `${messages.library.liveSlot} ${libraryLiveSlotLabel(
    clip,
    messages,
  )}`;

  return `${remoteClipSourceLabel(clip, messages)} · ${originalDuration} · ${liveSlot}`;
}

function remoteClipSourceLabel(clip: MediaClip, messages: Messages): string {
  if (clip.providerId) {
    return providerDisplayLabel(clip.providerId, messages);
  }

  if (clip.source === "local-demo") {
    return messages.queue.source.demo;
  }

  return messages.queue.source.library;
}

function trackLinkItems(clip: MediaClip): string[] {
  const labels = clip.trackLabels?.filter(Boolean) ?? [];

  if (labels.length) {
    return labels;
  }

  return (clip.trackIds ?? []).filter(Boolean).map(shortTrackId);
}

function shortTrackId(trackId: string): string {
  if (trackId.startsWith("spotify:track:")) {
    return `Spotify ${trackId.slice(-8)}`;
  }

  if (trackId.startsWith("manual-setlist:")) {
    return `Setlist ${trackId.slice(-8)}`;
  }

  if (trackId.startsWith("shazamkit:")) {
    return `Shazam ${trackId.slice(-8)}`;
  }

  return trackId.length > 18 ? `...${trackId.slice(-15)}` : trackId;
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
