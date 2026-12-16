import { ImageOff } from "lucide-react";
import type { Messages } from "../i18n";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { useStableSchedulerCountdown } from "../hooks/useStableSchedulerCountdown";
import type { MediaClip, PlayerState } from "../lib/player";
import { liveCockpitTracks } from "../lib/liveCockpitTracks";
import {
  formatCountdownTime,
  schedulerCountdownState,
} from "../lib/schedulerCountdown";

export function LiveCockpitOverview({
  beatClock,
  messages,
  playerState,
  remoteStatus,
}: {
  beatClock: UseBeatClockResult;
  messages: Messages;
  playerState: PlayerState;
  remoteStatus: RemoteStatus | null;
}) {
  const { now, next } = liveCockpitTracks(playerState);
  const trackContext = playerState.controls.trackContext;
  const countdown = useStableSchedulerCountdown(playerState.visual);
  const countdownState = schedulerCountdownState(playerState.visual);
  const countdownLabel = countdown
    ? `${countdown.beatsRemaining} Beats · ${formatCountdownTime(
        countdown.secondsRemaining,
      )}`
    : countdownState === "manual-paused"
      ? messages.scheduler.countdownPaused
      : messages.scheduler.countdownWaiting;
  const bpmSuffix = beatClock.state.bpm
    ? ` · ${beatClock.state.bpm.toFixed(1)} ${messages.beatClock.bpm}`
    : "";
  const statusItems = [
    {
      label: messages.remote.output,
      tone: playerState.outputOpen ? "ok" : "warn",
      value: playerState.outputOpen
        ? messages.remote.outputOpen
        : messages.remote.outputClosed,
    },
    {
      label: messages.beatClock.audioSource,
      tone: beatClock.state.status === "running" ? "ok" : "neutral",
      value: `${messages.beatClock.mode[beatClock.state.mode]} · ${messages.beatClock.status[beatClock.state.status]}`,
    },
    {
      label: messages.operations.trackSourceSelect,
      tone: trackContext ? "ok" : "neutral",
      value:
        trackContext?.providerId ??
        trackContext?.source ??
        messages.operations.trackSourceNone,
    },
    {
      label: messages.remote.title,
      tone: remoteStatus?.enabled ? "ok" : "warn",
      value: remoteStatus?.enabled
        ? `${messages.remote.statusOnline} · ${remoteStatus.websocketClients}`
        : messages.remote.statusOffline,
    },
    {
      label: messages.remote.liveAutoplay,
      tone: playerState.visual.settings.enabled ? "ok" : "neutral",
      value: playerState.visual.settings.enabled
        ? messages.remote.enabled
        : messages.remote.disabled,
    },
  ];

  return (
    <section
      aria-label={messages.cockpit.statusLabel}
      className="live-cockpit-overview"
    >
      <CockpitTrack
        clip={now}
        emptyLabel={messages.queue.empty}
        label={messages.cockpit.now}
        tone="program"
      />
      <CockpitTrack
        clip={next}
        emptyLabel={messages.cockpit.noNext}
        label={messages.cockpit.next}
        tone="cue"
      />
      <div className="live-cockpit-transition">
        <span>
          <em>{messages.scheduler.switchIn}</em>
          <strong>
            {countdownLabel}
            {bpmSuffix}
          </strong>
        </span>
        <span>
          <em>{messages.preview.crossfade}</em>
          <strong>
            {formatSeconds(playerState.visual.crossfadeMs / 1000)}
          </strong>
        </span>
        <i aria-hidden="true">
          <b style={{ transform: `scaleX(${countdown?.progress ?? 0})` }} />
        </i>
      </div>
      <dl className="live-cockpit-status">
        {statusItems.map((item) => (
          <div data-tone={item.tone} key={item.label}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function CockpitTrack({
  clip,
  emptyLabel,
  label,
  tone,
}: {
  clip: MediaClip | null;
  emptyLabel: string;
  label: string;
  tone: "cue" | "program";
}) {
  const title = clip?.title ?? emptyLabel;
  const thumbnailSrc = clip?.thumbnailSrc ?? clip?.posterSrc;

  return (
    <article className={`live-cockpit-track ${tone}`}>
      <span className="live-cockpit-track-label">{label}</span>
      <span className="live-cockpit-track-thumb" aria-hidden="true">
        {thumbnailSrc ? (
          <img alt="" decoding="async" loading="lazy" src={thumbnailSrc} />
        ) : (
          <ImageOff size={18} />
        )}
      </span>
      <span className="live-cockpit-track-copy">
        <strong title={title}>{title}</strong>
        {clip ? (
          <em>
            {clip.providerId ?? clip.source} · {formatClipDuration(clip)}
          </em>
        ) : null}
      </span>
    </article>
  );
}

function formatClipDuration(clip: MediaClip): string {
  const totalSeconds = Math.max(0, Math.round(clip.durationSeconds));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function formatSeconds(value: number): string {
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(Math.max(0, value))} s`;
}
