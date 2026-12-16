import {
  Check,
  Edit3,
  Eye,
  Folder,
  ListPlus,
  Music,
  Play,
  Trash2,
  Video,
} from "lucide-react";
import { useEffect } from "react";
import type { Locale, Messages } from "../i18n";
import { formatDateTime } from "../lib/dateFormatting";
import type { MediaClip, SchedulerTrackContext } from "../lib/player";
import { formatClipDuration, libraryLiveSlotLabel } from "./clipDurationLabels";
import { providerDisplayLabel } from "./providerDisplayLabel";

export function LibraryClipRow({
  canAcceptReview,
  clip,
  folders,
  locale,
  messages,
  previewOpen,
  selected,
  selectedForBatch,
  trackContext,
  onAcceptReview,
  onDelete,
  onEditTrackLinks,
  onMove,
  onPlay,
  onQueue,
  onRename,
  onTogglePreview,
  onToggleSelected,
}: {
  canAcceptReview: boolean;
  clip: MediaClip;
  folders: LibraryFolder[];
  locale: Locale;
  messages: Messages;
  previewOpen: boolean;
  selected: boolean;
  selectedForBatch: boolean;
  trackContext: SchedulerTrackContext | null;
  onAcceptReview: () => void;
  onDelete: () => void;
  onEditTrackLinks: () => void;
  onMove: (folderId: string) => void;
  onPlay: () => void;
  onQueue: () => void;
  onRename: () => void;
  onTogglePreview: () => void;
  onToggleSelected: () => void;
}) {
  const canPreview = Boolean(clip.src);
  const thumbnailSrc = clip.thumbnailSrc ?? clip.posterSrc;

  useEffect(() => {
    if (!previewOpen) return;
    return window.vjEngine?.onClosePreviewShortcut(onTogglePreview);
  }, [onTogglePreview, previewOpen]);

  return (
    <article
      className={selected ? "library-clip active" : "library-clip"}
      data-asset-id={clip.assetId ?? ""}
      data-clip-id={clip.id}
    >
      <label
        className="library-clip-select"
        title={messages.library.selectClip}
      >
        <input
          aria-label={messages.library.selectClip}
          checked={selectedForBatch}
          type="checkbox"
          onChange={onToggleSelected}
        />
      </label>
      <button
        className="library-clip-thumb"
        disabled={!canPreview}
        title={
          canPreview
            ? messages.library.previewClip
            : messages.library.previewUnavailable
        }
        type="button"
        onClick={onTogglePreview}
      >
        {thumbnailSrc ? (
          <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
        ) : (
          <Video size={16} />
        )}
        <span className="library-thumb-popover" role="tooltip">
          {thumbnailSrc ? (
            <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
          ) : (
            <span>
              <Video size={16} />
              {messages.library.previewUnavailable}
            </span>
          )}
        </span>
      </button>
      <div className="library-clip-main">
        <strong>{clip.title}</strong>
        <div className="library-clip-meta-grid">
          <LibraryMetaItem
            label={messages.library.provider}
            value={clipProviderLabel(clip, messages)}
          />
          <LibraryMetaItem
            label={messages.library.duration}
            value={clipDurationLabel(clip)}
          />
          <LibraryMetaItem
            label={messages.library.liveSlot}
            value={libraryLiveSlotLabel(clip, messages)}
          />
          <LibraryMetaItem
            label={messages.library.createdAt}
            value={formatDateTime(clip.createdAt, locale)}
          />
        </div>
        <LibraryTrackLinks
          clip={clip}
          messages={messages}
          trackContext={trackContext}
        />
      </div>
      <div className="library-clip-actions">
        <button
          className={previewOpen ? "active" : ""}
          disabled={!canPreview}
          title={
            canPreview
              ? messages.library.previewClip
              : messages.library.previewUnavailable
          }
          type="button"
          onClick={onTogglePreview}
        >
          <Eye size={15} />
          <span>
            {previewOpen
              ? messages.library.closePreview
              : messages.library.previewClip}
          </span>
        </button>
        <button type="button" onClick={onPlay} title={messages.library.playNow}>
          <Play size={15} />
          <span>{messages.library.playNow}</span>
        </button>
        <button
          type="button"
          onClick={onQueue}
          title={messages.library.addToQueue}
        >
          <ListPlus size={15} />
          <span>{messages.library.addToQueue}</span>
        </button>
        <button
          type="button"
          onClick={onRename}
          title={messages.library.renameClip}
        >
          <Edit3 size={15} />
        </button>
        <button
          type="button"
          onClick={onEditTrackLinks}
          title={messages.operations.editTrackLinks}
        >
          <Music size={15} />
          <span>{messages.operations.editTrackLinks}</span>
        </button>
        {canAcceptReview ? (
          <button
            type="button"
            onClick={onAcceptReview}
            title={messages.library.review.accept}
          >
            <Check size={15} />
            <span>{messages.library.review.accept}</span>
          </button>
        ) : null}
        <details className="library-folder-menu">
          <summary title={messages.library.moveToFolder}>
            <Folder size={15} />
            <span>{messages.library.moveToFolder}</span>
          </summary>
          <div className="library-clip-management">
            <label className="library-folder-select">
              <span>{messages.library.moveToFolder}</span>
              <select
                value={clip.folderId ?? ""}
                onChange={(event) => onMove(event.currentTarget.value)}
              >
                <option value="">{messages.library.unassignedFolder}</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
        <button
          className="danger"
          type="button"
          onClick={onDelete}
          title={messages.library.deleteClip}
        >
          <Trash2 size={15} />
          <span>{messages.library.deleteClip}</span>
        </button>
      </div>
      {previewOpen ? (
        <div className="library-clip-preview">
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

function LibraryMetaItem({ label, value }: { label: string; value: string }) {
  return (
    <span className="library-meta-item">
      <small>{label}</small>
      <span title={value}>{value}</span>
    </span>
  );
}

function LibraryTrackLinks({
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
  const primaryItem = items[0] ? trackDisplayParts(items[0]) : null;
  const remaining = Math.max(0, items.length - 1);

  return (
    <div
      className={
        currentMatch
          ? "library-track-links current-track"
          : "library-track-links"
      }
    >
      <span className="library-track-links-label">
        <Music size={14} />
        <span>{messages.library.linkedTracks}</span>
      </span>
      <span className="library-track-link-list">
        {currentMatch ? (
          <strong
            className="library-current-track-badge"
            title={trackContextTitle(trackContext)}
          >
            {messages.queue.currentTrackMatch}
          </strong>
        ) : null}
        {primaryItem ? (
          <span className="library-track-primary" title={items[0]}>
            <strong>{primaryItem.title}</strong>
            {primaryItem.artist ? <small>{primaryItem.artist}</small> : null}
          </span>
        ) : (
          <em className="library-track-empty">
            {messages.library.noLinkedTracks}
          </em>
        )}
        {remaining ? (
          <em className="library-track-more" title={items.slice(1).join("\n")}>
            +{remaining}
          </em>
        ) : null}
      </span>
    </div>
  );
}

function trackDisplayParts(label: string): {
  artist: string;
  title: string;
} {
  const separator = label.indexOf(" - ");
  if (separator < 1) return { artist: "", title: label };
  return {
    artist: label.slice(0, separator).trim(),
    title: label.slice(separator + 3).trim(),
  };
}

function clipDurationLabel(clip: MediaClip): string {
  return formatClipDuration(clip.durationSeconds);
}

function clipProviderLabel(clip: MediaClip, messages: Messages): string {
  const sourceId = clip.providerId ?? clip.source;

  if (sourceId) {
    return providerDisplayLabel(sourceId, messages);
  }

  return messages.library.unassignedFolder;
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

function trackContextTitle(trackContext: SchedulerTrackContext | null): string {
  if (!trackContext) {
    return "";
  }

  return [trackContext.artist, trackContext.title].filter(Boolean).join(" - ");
}
