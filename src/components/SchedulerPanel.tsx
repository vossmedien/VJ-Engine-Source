import { Gauge, ShieldCheck, TimerReset, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { useStableSchedulerCountdown } from "../hooks/useStableSchedulerCountdown";
import type { BeatClockState } from "../lib/beatClock";
import type { PlayerCommand, PlayerState } from "../lib/player";
import type {
  SchedulerCrossfadeBeats,
  SchedulerIntervalBeats,
  SchedulerSettings,
} from "../lib/scheduler";
import {
  formatCountdownTime,
  schedulerCountdownState,
} from "../lib/schedulerCountdown";
import { formatMessage, type Messages } from "../i18n";

type SchedulerPanelProps = {
  beatClockState: BeatClockState;
  playerState: PlayerState;
  messages: Messages;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
};

const intervalOptions: SchedulerIntervalBeats[] = [32, 64, 128, 256, 512];
const crossfadeOptions: SchedulerCrossfadeBeats[] = [2, 4, 8];

export function SchedulerPanel({
  beatClockState,
  playerState,
  messages,
  dispatchPlayerCommand,
}: SchedulerPanelProps) {
  const visual = playerState.visual;
  const settings = visual.settings;
  const activeRate = visual.layerPlaybackRates[playerState.activeLayer] ?? 1;
  const countdown = useStableSchedulerCountdown(visual);
  const nextBeatLabel =
    visual.nextSwitchBeat === null ? "--" : String(visual.nextSwitchBeat);
  const countdownLabel = countdown
    ? `${countdown.beatsRemaining} Beats · ${formatCountdownTime(
        countdown.secondsRemaining,
      )}`
    : schedulerCountdownState(visual) === "manual-paused"
      ? messages.scheduler.countdownPaused
      : messages.scheduler.countdownWaiting;
  const message = schedulerStatusMessage(
    messages,
    visual.status,
    settings.intervalBeats,
  );

  const updateSettings = (nextSettings: Partial<SchedulerSettings>) => {
    dispatchPlayerCommand({
      type: "set-scheduler-settings",
      settings: nextSettings,
    });
  };

  return (
    <section className="scheduler-panel" aria-labelledby="scheduler-heading">
      <div className="panel-heading">
        <div>
          <h2 id="scheduler-heading">{messages.scheduler.title}</h2>
          <p>{message}</p>
        </div>
        <span className={`scheduler-status scheduler-status-${visual.status}`}>
          {messages.scheduler.status[visual.status]}
        </span>
      </div>

      <div className="scheduler-metrics">
        <SchedulerMetric
          icon={<TimerReset size={16} />}
          label={messages.scheduler.next}
          value={nextBeatLabel}
        />
        <SchedulerMetric
          icon={<TimerReset size={16} />}
          label={messages.scheduler.switchIn}
          value={countdownLabel}
        />
        <SchedulerMetric
          icon={<Gauge size={16} />}
          label={messages.scheduler.rate}
          value={`${activeRate.toFixed(2)}x`}
        />
        <SchedulerMetric
          icon={<Zap size={16} />}
          label={messages.scheduler.pulse}
          value={`${Math.round(visual.frame.uniforms.pulse * 100)}`}
        />
      </div>

      <div className="scheduler-countdown">
        <i style={{ transform: `scaleX(${countdown?.progress ?? 0})` }} />
      </div>

      <div className="scheduler-controls">
        <label className="toggle-control">
          <input
            id="scheduler-enabled"
            name="scheduler-enabled"
            type="checkbox"
            checked={settings.enabled}
            onChange={(event) =>
              updateSettings({ enabled: event.currentTarget.checked })
            }
          />
          <span>{messages.scheduler.autoSync}</span>
        </label>

        <div
          className="segmented-control"
          aria-label={messages.scheduler.switchInterval}
        >
          {intervalOptions.map((interval) => (
            <button
              className={settings.intervalBeats === interval ? "selected" : ""}
              key={interval}
              type="button"
              onClick={() => updateSettings({ intervalBeats: interval })}
            >
              {interval}
            </button>
          ))}
        </div>

        <div
          className="segmented-control"
          aria-label={messages.scheduler.crossfade}
        >
          {crossfadeOptions.map((crossfade) => (
            <button
              className={
                settings.crossfadeBeats === crossfade ? "selected" : ""
              }
              key={crossfade}
              type="button"
              onClick={() => updateSettings({ crossfadeBeats: crossfade })}
            >
              {crossfade}
            </button>
          ))}
        </div>

        <label className="scheduler-range">
          <span>{messages.scheduler.maxLoops}</span>
          <input
            id="max-clip-loops"
            max="8"
            min="1"
            name="max-clip-loops"
            step="1"
            type="range"
            value={settings.maxClipLoops}
            onChange={(event) =>
              updateSettings({
                maxClipLoops: Number(event.currentTarget.value),
              })
            }
          />
          <strong>{settings.maxClipLoops}x</strong>
        </label>

        <label className="scheduler-range">
          <span>{messages.scheduler.intensity}</span>
          <input
            id="effect-intensity"
            name="effect-intensity"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={settings.effectIntensity}
            onChange={(event) =>
              updateSettings({
                effectIntensity: Number(event.currentTarget.value),
              })
            }
          />
          <strong>{Math.round(settings.effectIntensity * 100)}</strong>
        </label>

        <label className="scheduler-range">
          <span>{messages.scheduler.sensitivity}</span>
          <input
            id="effect-sensitivity"
            name="effect-sensitivity"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={settings.sensitivity}
            onChange={(event) =>
              updateSettings({ sensitivity: Number(event.currentTarget.value) })
            }
          />
          <strong>{Math.round(settings.sensitivity * 100)}</strong>
        </label>

        <label className="toggle-control">
          <input
            id="anti-strobe"
            name="anti-strobe"
            type="checkbox"
            checked={settings.antiStrobe}
            onChange={(event) =>
              updateSettings({ antiStrobe: event.currentTarget.checked })
            }
          />
          <span>
            <ShieldCheck size={15} />
            {messages.scheduler.antiStrobe}
          </span>
        </label>
      </div>

      <div
        className="scheduler-bands"
        aria-label={messages.scheduler.effectUniforms}
      >
        <UniformMeter
          label={messages.beatClock.low}
          value={beatClockState.bands.low}
        />
        <UniformMeter
          label={messages.beatClock.mid}
          value={beatClockState.bands.mid}
        />
        <UniformMeter
          label={messages.beatClock.high}
          value={beatClockState.bands.high}
        />
      </div>
    </section>
  );
}

function SchedulerMetric({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="scheduler-metric">
      <span>{icon}</span>
      <em>{label}</em>
      <strong>{value}</strong>
    </div>
  );
}

function schedulerStatusMessage(
  messages: Messages,
  status: PlayerState["visual"]["status"],
  intervalBeats: number,
): string {
  if (status === "locked") {
    return formatMessage(messages.scheduler.message.locked, {
      beats: intervalBeats,
    });
  }

  return messages.scheduler.message[status];
}

function UniformMeter({ label, value }: { label: string; value: number }) {
  return (
    <div className="uniform-meter">
      <span>{label}</span>
      <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, value))})` }} />
    </div>
  );
}
