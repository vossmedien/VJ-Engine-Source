import {
  Ban,
  Lock,
  MonitorUp,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Shuffle,
  Square,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { Messages } from "../i18n";
import {
  hasMissingSystemAudioSignal,
  type BeatClockState,
} from "../lib/beatClock";
import type { PlayerState, VisualStyle } from "../lib/player";
import { RemoteButton, RemoteSlider, RemoteStat } from "./RemoteControls";

type RemoteLivePanelProps = {
  autoplayEnabled: boolean;
  beatClockState: BeatClockState | null;
  messages: Messages;
  outputDisplayId: number | null;
  playerState: PlayerState;
  remoteConfidence: number;
  schedulerCountdownLabel: string;
  schedulerProgress: number;
  isCommandPending: (command: Record<string, unknown>) => boolean;
  onCommand: (command: Record<string, unknown>) => void | Promise<unknown>;
};

const styleOptions: VisualStyle[] = [
  "techno",
  "house",
  "minimal",
  "rave",
  "abstract",
  "dancer",
  "equalizer",
  "tunnel",
  "laser",
  "crowd",
];
const intervalOptions = [4, 8, 16, 32, 64, 128, 256, 512] as const;

export function RemoteLivePanel({
  autoplayEnabled,
  beatClockState,
  isCommandPending,
  messages,
  onCommand,
  outputDisplayId,
  playerState,
  remoteConfidence,
  schedulerCountdownLabel,
  schedulerProgress,
}: RemoteLivePanelProps) {
  const audioMode = beatClockState?.mode ?? "idle";
  const activeClipId =
    playerState.layers[playerState.activeLayer]?.clipId ??
    playerState.selectedClipId;
  const autoplayStatus = autoplayEnabled
    ? messages.remote.liveAutoplayOn
    : messages.remote.liveAutoplayOff;
  const shuffleLabel = playerState.visual.settings.shuffle
    ? messages.scheduler.shuffleOn
    : messages.scheduler.shuffleOff;
  const hasNoSystemAudioSignal = hasMissingSystemAudioSignal(beatClockState);
  const outputCommand =
    outputDisplayId !== null
      ? { command: "open-output", displayId: outputDisplayId }
      : { command: "open-output" };
  const [banConfirmationClipId, setBanConfirmationClipId] = useState<
    string | null
  >(null);
  const [blackoutConfirmationArmed, setBlackoutConfirmationArmed] =
    useState(false);
  const banConfirmationArmed =
    Boolean(activeClipId) && banConfirmationClipId === activeClipId;
  const visualOffsetMs = beatClockState?.visualOffsetMs ?? 0;
  const sendVisualOffset = (value: number) => {
    onCommand({
      command: "set-visual-offset",
      value: Math.min(500, Math.max(-500, value)),
    });
  };
  const requestBanClip = () => {
    if (!banConfirmationArmed) {
      setBanConfirmationClipId(activeClipId);
      return;
    }

    setBanConfirmationClipId(null);
    onCommand({ command: "ban-current-clip" });
  };
  const requestBlackout = () => {
    if (playerState.controls.blackout || blackoutConfirmationArmed) {
      setBlackoutConfirmationArmed(false);
      onCommand({ command: "toggle-blackout" });
      return;
    }

    setBlackoutConfirmationArmed(true);
  };

  useEffect(() => {
    if (!blackoutConfirmationArmed) return;
    const timer = window.setTimeout(
      () => setBlackoutConfirmationArmed(false),
      4_000,
    );
    return () => window.clearTimeout(timer);
  }, [blackoutConfirmationArmed]);

  return (
    <section className="remote-live-stack">
      <section className="remote-card remote-live-deck">
        <div className="remote-live-heading">
          <h2>{messages.remote.tabs.live}</h2>
          <span>{messages.remote.styles[playerState.controls.style]}</span>
        </div>
        <div className="remote-action-grid remote-live-output-control">
          <RemoteButton
            icon={
              playerState.outputOpen ? (
                <Square size={18} />
              ) : (
                <MonitorUp size={18} />
              )
            }
            label={
              playerState.outputOpen
                ? messages.remote.actions.closeOutput
                : messages.remote.actions.openOutput
            }
            pending={isCommandPending(
              playerState.outputOpen
                ? { command: "close-output" }
                : outputCommand,
            )}
            primary={!playerState.outputOpen}
            onClick={() =>
              onCommand(
                playerState.outputOpen
                  ? { command: "close-output" }
                  : outputCommand,
              )
            }
          />
        </div>
        <div className="remote-action-grid remote-live-primary-actions remote-live-transport">
          <RemoteButton
            icon={playerState.playing ? <Pause /> : <Play />}
            label={
              playerState.playing
                ? messages.remote.actions.pause
                : messages.remote.actions.play
            }
            pending={isCommandPending({ command: "toggle-playing" })}
            onClick={() => onCommand({ command: "toggle-playing" })}
          />
          <RemoteButton
            icon={<SkipBack size={18} />}
            label={messages.remote.actions.previous}
            pending={isCommandPending({ command: "previous" })}
            onClick={() => onCommand({ command: "previous" })}
          />
          <RemoteButton
            icon={<SkipForward size={18} />}
            label={messages.remote.actions.next}
            pending={isCommandPending({ command: "next" })}
            primary={playerState.outputOpen}
            onClick={() => onCommand({ command: "next" })}
          />
        </div>
        <label className="remote-field-stack remote-style-field">
          <span>{messages.remote.style}</span>
          <select
            value={playerState.controls.style}
            onChange={(event) =>
              void onCommand({
                command: "set-style",
                style: event.currentTarget.value,
              })
            }
          >
            {styleOptions.map((style) => (
              <option key={style} value={style}>
                {messages.remote.styles[style]}
              </option>
            ))}
          </select>
        </label>
        <div className="remote-live-danger-zone">
          <span>{messages.remote.criticalActions}</span>
          <div className="remote-action-grid remote-live-secondary-actions">
            <RemoteButton
              ariaLabel={
                banConfirmationArmed
                  ? messages.remote.actions.banClipConfirmAccessible
                  : messages.remote.actions.banClip
              }
              danger
              icon={<Ban size={18} />}
              label={
                banConfirmationArmed
                  ? messages.remote.actions.banClipConfirm
                  : messages.remote.actions.banClip
              }
              pending={isCommandPending({ command: "ban-current-clip" })}
              onClick={requestBanClip}
            />
            <RemoteButton
              ariaLabel={
                blackoutConfirmationArmed
                  ? messages.remote.actions.blackoutConfirmAccessible
                  : undefined
              }
              danger={
                playerState.controls.blackout || blackoutConfirmationArmed
              }
              icon={
                blackoutConfirmationArmed ? (
                  <Lock size={18} />
                ) : (
                  <Square size={18} />
                )
              }
              label={
                playerState.controls.blackout
                  ? messages.remote.actions.clearBlackout
                  : blackoutConfirmationArmed
                    ? messages.remote.actions.blackoutConfirm
                    : messages.remote.actions.blackout
              }
              pending={isCommandPending({ command: "toggle-blackout" })}
              onClick={requestBlackout}
            />
          </div>
        </div>
      </section>

      <section className="remote-card remote-live-timing">
        <div className="remote-live-heading">
          <h2>{messages.remote.liveSyncTitle}</h2>
          <span>{messages.beatClock.mode[audioMode]}</span>
        </div>
        <div className="remote-live-sync-grid">
          <article className="remote-live-countdown-card">
            <span>{messages.scheduler.switchIn}</span>
            <strong>{schedulerCountdownLabel}</strong>
            <div className="remote-countdown">
              <i style={{ transform: `scaleX(${schedulerProgress})` }} />
            </div>
          </article>
          <article className="remote-live-autoplay-card">
            <span>{messages.remote.liveAutoplay}</span>
            <strong>{autoplayStatus}</strong>
            <div className="remote-action-grid remote-live-autoplay-action">
              <RemoteButton
                icon={autoplayEnabled ? <Pause /> : <Play />}
                label={
                  autoplayEnabled
                    ? messages.scheduler.autoplayStop
                    : messages.scheduler.autoplayResume
                }
                pending={isCommandPending({
                  command: "set-autoplay-enabled",
                  enabled: !autoplayEnabled,
                })}
                onClick={() =>
                  onCommand({
                    command: "set-autoplay-enabled",
                    enabled: !autoplayEnabled,
                  })
                }
              />
              <RemoteButton
                icon={<Shuffle />}
                label={shuffleLabel}
                pending={isCommandPending({
                  command: "set-shuffle-enabled",
                  enabled: !playerState.visual.settings.shuffle,
                })}
                primary={playerState.visual.settings.shuffle}
                onClick={() =>
                  onCommand({
                    command: "set-shuffle-enabled",
                    enabled: !playerState.visual.settings.shuffle,
                  })
                }
              />
            </div>
          </article>
        </div>
        <div className="remote-clock-stats remote-live-clock-stats">
          <RemoteStat
            label={messages.beatClock.confidence}
            value={`${Math.round(remoteConfidence * 100)}%`}
          />
          <RemoteStat
            label={messages.scheduler.pulse}
            value={`${Math.round(
              playerState.visual.frame.uniforms.pulse * 100,
            )}%`}
          />
          <RemoteStat
            label={messages.scheduler.title}
            value={messages.scheduler.status[playerState.visual.status]}
          />
        </div>
        <section className="remote-live-audio-card">
          <div>
            <h3>{messages.beatClock.audioSource}</h3>
            <p>{messages.remote.liveAudioHint}</p>
          </div>
          <label className="remote-field-stack remote-source-select">
            <span>{messages.beatClock.currentSource}</span>
            <select
              value={audioMode}
              onChange={(event) =>
                onCommand({
                  command: remoteAudioSourceCommand(event.currentTarget.value),
                })
              }
            >
              <option value="system">{messages.beatClock.systemAudio}</option>
              <option value="live">{messages.beatClock.microphone}</option>
              <option value="simulator">{messages.beatClock.simulator}</option>
              <option value="idle">{messages.beatClock.off}</option>
            </select>
          </label>
          {hasNoSystemAudioSignal ? (
            <div className="remote-live-audio-help" role="status">
              <strong>{messages.beatClock.noSignalHelpTitle}</strong>
              <p>{messages.beatClock.noSignalHelpBody}</p>
              <div className="remote-live-audio-help-actions">
                <button
                  disabled={isCommandPending({
                    command: "start-system-audio",
                  })}
                  type="button"
                  onClick={() => onCommand({ command: "start-system-audio" })}
                >
                  {messages.beatClock.retrySystemAudio}
                </button>
                <button
                  disabled={isCommandPending({ command: "start-live" })}
                  type="button"
                  onClick={() => onCommand({ command: "start-live" })}
                >
                  {messages.beatClock.useMicrophoneInput}
                </button>
                <button
                  disabled={isCommandPending({ command: "start-simulator" })}
                  type="button"
                  onClick={() => onCommand({ command: "start-simulator" })}
                >
                  {messages.beatClock.useSimulatorFallback}
                </button>
              </div>
            </div>
          ) : null}
        </section>
        <div className="remote-action-grid remote-live-secondary-actions">
          <RemoteButton
            icon={<Zap size={18} />}
            label={messages.remote.actions.tapBpm}
            pending={isCommandPending({ command: "tap-bpm" })}
            onClick={() => onCommand({ command: "tap-bpm" })}
          />
          <RemoteButton
            icon={<Lock size={18} />}
            label={messages.remote.actions.lockBpm}
            pending={isCommandPending({ command: "toggle-bpm-lock" })}
            onClick={() => onCommand({ command: "toggle-bpm-lock" })}
          />
        </div>
        <RemoteSlider
          formatValue={(value) => `${Math.round(value)}ms`}
          label={messages.beatClock.visualOffset}
          max={500}
          min={-500}
          step={5}
          value={visualOffsetMs}
          onChange={sendVisualOffset}
        />
        <div
          aria-label={messages.beatClock.visualOffset}
          className="remote-offset-nudges"
        >
          <button
            aria-label={`${messages.beatClock.visualOffset} -20ms`}
            type="button"
            onClick={() => sendVisualOffset(visualOffsetMs - 20)}
          >
            -20ms
          </button>
          <button
            aria-label={`${messages.beatClock.visualOffset} 0ms`}
            type="button"
            onClick={() => sendVisualOffset(0)}
          >
            0ms
          </button>
          <button
            aria-label={`${messages.beatClock.visualOffset} +20ms`}
            type="button"
            onClick={() => sendVisualOffset(visualOffsetMs + 20)}
          >
            +20ms
          </button>
        </div>
      </section>

      <section className="remote-card remote-live-tuning">
        <h2>{messages.scheduler.title}</h2>
        <div className="remote-scheduler-interval">
          <span>{messages.scheduler.switchInterval}</span>
          <div
            aria-label={messages.scheduler.switchInterval}
            className="segmented-control"
          >
            {intervalOptions.map((interval) => (
              <button
                className={
                  playerState.visual.settings.intervalBeats === interval
                    ? "selected"
                    : ""
                }
                key={interval}
                type="button"
                onClick={() =>
                  onCommand({ command: "set-switch-interval", value: interval })
                }
              >
                {interval}
              </button>
            ))}
          </div>
        </div>
        <RemoteSlider
          label={messages.remote.energy}
          value={playerState.controls.energy}
          onChange={(value) => onCommand({ command: "set-energy", value })}
        />
        <RemoteSlider
          label={messages.remote.sensitivity}
          value={playerState.controls.sensitivity}
          onChange={(value) => onCommand({ command: "set-sensitivity", value })}
        />
        <RemoteSlider
          formatValue={(value) => `${Math.round(value)}x`}
          label={messages.scheduler.maxLoops}
          max={8}
          min={1}
          step={1}
          value={playerState.visual.settings.maxClipLoops}
          onChange={(value) =>
            onCommand({
              command: "set-max-clip-loops",
              value,
            })
          }
        />
      </section>
    </section>
  );
}

function remoteAudioSourceCommand(value: string): string {
  if (value === "live") {
    return "start-live";
  }

  if (value === "system") {
    return "start-system-audio";
  }

  if (value === "simulator") {
    return "start-simulator";
  }

  return "stop-beatclock";
}
