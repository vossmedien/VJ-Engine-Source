import {
  ChevronDown,
  ChevronUp,
  Loader2,
  MoreHorizontal,
  Play,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { clipMetaLabel } from "./remoteQueueModel";

export function RemoteQueueFocus({
  clip,
  fallback,
  label,
  messages,
}: {
  clip: MediaClip | null;
  fallback: string;
  label: string;
  messages: Messages;
}) {
  return (
    <article className="remote-queue-focus">
      <RemoteClipPoster clip={clip} className="remote-queue-focus-poster" />
      <span>{label}</span>
      <strong>{clip?.title ?? fallback}</strong>
      <em>{clip ? clipMetaLabel(clip, messages) : "--"}</em>
    </article>
  );
}

export function RemotePendingAiRow({
  job,
  messages,
}: {
  job: AiVideoJobStatus;
  messages: Messages;
}) {
  return (
    <article className="remote-queue-row remote-queue-row-pending">
      <span className="remote-queue-poster remote-queue-pending-poster">
        {job.status === "running" ? (
          <Loader2 className="spin-icon" size={17} />
        ) : (
          <Sparkles size={17} />
        )}
      </span>
      <div className="remote-queue-main">
        <strong>{job.title ?? messages.operations.aiGenerate}</strong>
        <span>
          {messages.operations.status[job.status]} ·{" "}
          {messages.operations.aiPlayNext}
        </span>
      </div>
      <div className="remote-queue-actions">
        <button disabled type="button">
          <Sparkles size={15} />
          <span>{`${job.seconds}s`}</span>
        </button>
      </div>
    </article>
  );
}

export function RemoteQueueRow({
  active,
  clip,
  downBeforeClipId,
  fresh,
  isFirst,
  isLast,
  isCommandPending,
  messages,
  selectedForBatch,
  onMoveClip,
  onPlayClip,
  onRemoveClip,
  onToggleSelected,
  upBeforeClipId,
}: {
  active: boolean;
  clip: MediaClip;
  downBeforeClipId: string | null;
  fresh: boolean;
  isFirst: boolean;
  isLast: boolean;
  isCommandPending: (command: Record<string, unknown>) => boolean;
  messages: Messages;
  selectedForBatch: boolean;
  onMoveClip: (
    clipId: string,
    beforeClipId: string | null,
  ) => void | Promise<unknown>;
  onPlayClip: (clipId: string) => void | Promise<unknown>;
  onRemoveClip: (clip: MediaClip) => void;
  onToggleSelected: () => void;
  upBeforeClipId: string | null;
}) {
  const reorderPending = isCommandPending({
    command: "reorder-clip",
    clipId: clip.id,
  });
  const metaLabel = active
    ? `${messages.queue.active} · ${clipMetaLabel(clip, messages)}`
    : clipMetaLabel(clip, messages);

  return (
    <article
      className={[
        "remote-queue-row",
        active ? "active" : "",
        fresh ? "remote-queue-row-fresh" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-asset-id={clip.assetId ?? ""}
      data-clip-id={clip.id}
    >
      <label className="remote-queue-select" title={messages.queue.selectClip}>
        <input
          aria-label={messages.queue.selectClip}
          checked={selectedForBatch}
          type="checkbox"
          onChange={onToggleSelected}
        />
      </label>
      <RemoteClipPoster clip={clip} />
      <div className="remote-queue-main">
        <strong>{clip.title}</strong>
        <span>{metaLabel}</span>
      </div>
      <div className="remote-queue-actions">
        <button
          aria-label={messages.queue.playNow}
          className="remote-queue-play-button"
          disabled={isCommandPending({
            command: "play-clip",
            clipId: clip.id,
          })}
          title={messages.queue.playNow}
          type="button"
          onClick={() => void onPlayClip(clip.id)}
        >
          <Play size={16} />
          <span>{messages.queue.playNow}</span>
        </button>
        <details className="remote-queue-more-actions">
          <summary aria-label={messages.queue.moreActions}>
            <MoreHorizontal size={18} />
          </summary>
          <div>
            <button
              aria-label={messages.queue.moveUp}
              disabled={isFirst || reorderPending}
              title={messages.queue.moveUp}
              type="button"
              onClick={() => void onMoveClip(clip.id, upBeforeClipId)}
            >
              <ChevronUp size={16} />
              <span>{messages.queue.moveUp}</span>
            </button>
            <button
              aria-label={messages.queue.moveDown}
              disabled={isLast || reorderPending}
              title={messages.queue.moveDown}
              type="button"
              onClick={() => void onMoveClip(clip.id, downBeforeClipId)}
            >
              <ChevronDown size={16} />
              <span>{messages.queue.moveDown}</span>
            </button>
            <button
              aria-label={messages.queue.remove}
              className="danger"
              disabled={isCommandPending({
                command: "remove-clip",
                clipId: clip.id,
              })}
              title={messages.queue.remove}
              type="button"
              onClick={() => onRemoveClip(clip)}
            >
              <Trash2 size={16} />
              <span>{messages.queue.remove}</span>
            </button>
          </div>
        </details>
      </div>
    </article>
  );
}

export function RemoteClipPoster({
  className = "",
  clip,
}: {
  className?: string;
  clip: MediaClip | null;
}) {
  const thumbnailSrc = clip?.thumbnailSrc ?? clip?.posterSrc;

  return (
    <span
      className={["remote-queue-poster", className].filter(Boolean).join(" ")}
    >
      {thumbnailSrc ? (
        <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
      ) : null}
    </span>
  );
}
