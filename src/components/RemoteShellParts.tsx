import { RotateCcw } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import type { RemoteFeedbackItem } from "./remoteFeedback";
import type { RemoteClipDeleteSource } from "./RemoteQueuePanel";
import { useModalDialog } from "./useModalDialog";

export function RemoteHeader({
  connected,
  messages,
  onResetSession,
}: {
  connected: boolean;
  messages: Messages;
  onResetSession: () => void | Promise<unknown>;
}) {
  return (
    <header className="remote-header">
      <div>
        <h1>{messages.remote.title}</h1>
      </div>
      <div className="remote-header-actions">
        <button
          aria-label={messages.queue.newSession}
          className="remote-header-reset"
          title={messages.queue.newSessionConfirm}
          type="button"
          onClick={() => void onResetSession()}
        >
          <RotateCcw size={16} />
          <span>{messages.queue.newSession}</span>
        </button>
        <span
          className={
            connected ? "remote-status online" : "remote-status offline"
          }
        >
          {connected
            ? messages.remote.statusOnline
            : messages.remote.statusOffline}
        </span>
      </div>
    </header>
  );
}

export function RemoteNowSummary({
  activeClip,
  countdownLabel,
  countdownProgress = 0,
  nextClip,
  messages,
  transitionDurationMs = 0,
}: {
  activeClip: MediaClip | null;
  countdownLabel?: string;
  countdownProgress?: number;
  nextClip: MediaClip | null;
  messages: Messages;
  transitionDurationMs?: number;
}) {
  const title = activeClip?.title ?? messages.remote.noCurrentClip;
  const nextTitle = nextClip?.title ?? messages.cockpit.noNext;

  return (
    <div className="remote-now-stack">
      <div className="remote-now-summary remote-program-cue">
        <RemoteNowTrack
          clip={activeClip}
          label={messages.cockpit.now}
          title={title}
          tone="program"
        />
        <RemoteNowTrack
          clip={nextClip}
          label={messages.cockpit.next}
          title={nextTitle}
          tone="cue"
        />
      </div>
      {countdownLabel ? (
        <div className="remote-now-transition">
          <span>
            <em>{messages.scheduler.switchIn}</em>
            <strong>{countdownLabel}</strong>
          </span>
          <span>
            <em>{messages.preview.crossfade}</em>
            <strong>{formatTransitionDuration(transitionDurationMs)}</strong>
          </span>
          <i aria-hidden="true">
            <b
              style={{
                transform: `scaleX(${Math.min(1, Math.max(0, countdownProgress))})`,
              }}
            />
          </i>
        </div>
      ) : null}
    </div>
  );
}

function RemoteNowTrack({
  clip,
  label,
  title,
  tone,
}: {
  clip: MediaClip | null;
  label: string;
  title: string;
  tone: "cue" | "program";
}) {
  const thumbnailSrc = clip?.thumbnailSrc ?? clip?.posterSrc;

  return (
    <div className={`remote-now-track ${tone}`}>
      <span className="remote-now-poster">
        {thumbnailSrc ? (
          <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
        ) : null}
      </span>
      <span className="remote-now-main">
        <em>{label}</em>
        <strong title={title}>{title}</strong>
      </span>
    </div>
  );
}

function formatTransitionDuration(durationMs: number): string {
  const seconds = Math.max(0, durationMs) / 1000;
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(seconds)} s`;
}

export function RemoteQueueDeleteDialog({
  clip,
  deleting,
  messages,
  source,
  onCancel,
  onDeleteLibrary,
  onRemovePlaylist,
}: {
  clip: MediaClip;
  deleting: boolean;
  messages: Messages;
  source: RemoteClipDeleteSource;
  onCancel: () => void;
  onDeleteLibrary: () => void;
  onRemovePlaylist: () => void;
}) {
  const libraryOnly = source === "library";
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog<HTMLElement>({
    initialFocusRef: cancelButtonRef,
    onClose: onCancel,
  });

  return (
    <div
      className="delete-dialog-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <section
        aria-labelledby="remote-delete-dialog-title"
        aria-modal="true"
        className="delete-dialog"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="remote-delete-dialog-title">
          {libraryOnly
            ? messages.library.deleteClip
            : messages.queue.deleteDialogTitle}
        </h2>
        <p>
          {libraryOnly
            ? messages.library.deleteClipConfirm
            : messages.queue.deleteDialogBody}
        </p>
        <strong>{clip.title}</strong>
        <div className="delete-dialog-actions">
          {libraryOnly ? null : (
            <button type="button" onClick={onRemovePlaylist}>
              {messages.queue.deleteOnlyPlaylist}
            </button>
          )}
          <button
            className="danger"
            disabled={deleting}
            type="button"
            onClick={onDeleteLibrary}
          >
            {messages.queue.deleteFromLibrary}
          </button>
          <button ref={cancelButtonRef} type="button" onClick={onCancel}>
            {messages.queue.cancel}
          </button>
        </div>
      </section>
    </div>
  );
}

export function RemoteTabButton({
  active,
  buttonRef,
  icon,
  label,
  meta,
  metaAccessibleLabel,
  panelId,
  tabId,
  onClick,
  onKeyDown,
}: {
  active: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  icon: ReactNode;
  label: string;
  meta?: string;
  metaAccessibleLabel?: string;
  panelId?: string;
  tabId?: string;
  onClick: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const ariaLabel = meta && metaAccessibleLabel ? metaAccessibleLabel : label;

  return (
    <button
      aria-controls={panelId}
      aria-label={ariaLabel}
      aria-selected={active}
      className={active ? "remote-tab active" : "remote-tab"}
      id={tabId}
      ref={buttonRef}
      role="tab"
      tabIndex={active ? 0 : -1}
      type="button"
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {icon}
      <span>{label}</span>
      {meta ? <strong aria-hidden="true">{meta}</strong> : null}
    </button>
  );
}

export function RemoteFeedbackToast({
  feedback,
}: {
  feedback: RemoteFeedbackItem;
}) {
  return (
    <div
      className={`remote-feedback-toast ${feedback.tone}`}
      role={feedback.tone === "error" ? "alert" : "status"}
    >
      <span>{feedback.message}</span>
    </div>
  );
}
