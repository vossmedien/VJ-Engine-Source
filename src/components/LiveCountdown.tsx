import type { Messages } from "../i18n";
import { useStableSchedulerCountdown } from "../hooks/useStableSchedulerCountdown";
import type { PlayerState } from "../lib/player";
import {
  formatCountdownTime,
  schedulerCountdownState,
} from "../lib/schedulerCountdown";

export function LiveCountdown({
  messages,
  visual,
  onToggleAutoplay,
  onToggleShuffle,
}: {
  messages: Messages;
  visual: PlayerState["visual"];
  onToggleAutoplay: () => void;
  onToggleShuffle: () => void;
}) {
  const countdown = useStableSchedulerCountdown(visual);
  const countdownState = schedulerCountdownState(visual);
  const isAutoplayEnabled = visual.settings.enabled;
  const value = countdown
    ? `${countdown.beatsRemaining} Beats · ${formatCountdownTime(
        countdown.secondsRemaining,
      )}`
    : countdownState === "manual-paused"
      ? messages.scheduler.countdownPaused
      : messages.scheduler.countdownWaiting;
  const buttonLabel = isAutoplayEnabled
    ? messages.scheduler.autoplayStop
    : messages.scheduler.autoplayResume;
  const shuffleLabel = visual.settings.shuffle
    ? messages.scheduler.shuffleOn
    : messages.scheduler.shuffleOff;

  return (
    <div
      className={
        isAutoplayEnabled ? "live-countdown" : "live-countdown is-paused"
      }
    >
      <div className="live-countdown-main">
        <span>{messages.scheduler.nextVideo}</span>
        <strong>{value}</strong>
      </div>
      <div className="live-countdown-actions">
        <button className="primary" type="button" onClick={onToggleAutoplay}>
          {buttonLabel}
        </button>
        <button
          aria-pressed={visual.settings.shuffle}
          className={visual.settings.shuffle ? "active" : ""}
          type="button"
          onClick={onToggleShuffle}
        >
          {shuffleLabel}
        </button>
      </div>
      <i style={{ transform: `scaleX(${countdown?.progress ?? 0})` }} />
    </div>
  );
}
