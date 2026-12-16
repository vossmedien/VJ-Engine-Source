import {
  Activity,
  Hand,
  Lock,
  Mic,
  RefreshCw,
  SlidersHorizontal,
  Settings,
  Timer,
  Unlock,
  Volume2,
  Waves,
} from "lucide-react";
import type { ReactNode } from "react";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { translateRuntimeText, type Messages } from "../i18n";
import {
  SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
  hasMissingSystemAudioSignal,
} from "../lib/beatClock";

export function BeatClockPanel({
  beatClock,
  messages,
}: {
  beatClock: UseBeatClockResult;
  messages: Messages;
}) {
  const state = beatClock.state;
  const bpmLabel = state.bpm ? state.bpm.toFixed(1) : "--";
  const confidenceLabel = `${Math.round(state.confidence * 100)}%`;
  const phaseLabel = `${Math.round(state.phase * 100)}%`;
  const statusLabel = messages.beatClock.status[state.status];
  const modeLabel = messages.beatClock.mode[state.mode];
  const selectedDeviceLabel =
    beatClock.devices.find(
      (device) => device.deviceId === beatClock.selectedDeviceId,
    )?.label ?? messages.beatClock.noInputDevices;
  const sourceDetailLabel =
    state.mode === "live"
      ? translateRuntimeText(selectedDeviceLabel, messages)
      : messages.beatClock.mode[state.mode];
  const showSystemAudioPermission =
    state.status === "permission-denied" && state.mode === "system";
  const showSystemAudioNoSignal = hasMissingSystemAudioSignal(state);
  const showSystemAudioError =
    state.mode === "system" && state.status === "error";
  const displayMessage = showSystemAudioNoSignal
    ? SYSTEM_AUDIO_NO_SIGNAL_MESSAGE
    : state.message;
  const handleAudioSourceChange = (value: string) => {
    if (value === "live") {
      void beatClock.startLive();
    } else if (value === "system") {
      void beatClock.startSystemAudio();
    } else if (value === "simulator") {
      beatClock.startSimulator();
    } else {
      beatClock.stop();
    }
  };

  return (
    <section className="beat-panel" aria-labelledby="beat-heading">
      <div className="panel-heading">
        <div>
          <h2 id="beat-heading">{messages.beatClock.title}</h2>
          <p>{translateRuntimeText(displayMessage, messages)}</p>
        </div>
        <span className={`beat-status beat-status-${state.status}`}>
          {statusLabel} · {modeLabel}
        </span>
      </div>

      <div className="beat-metrics">
        <MetricTile
          icon={<Timer size={16} />}
          label={messages.beatClock.bpm}
          value={bpmLabel}
        />
        <MetricTile
          icon={<Activity size={16} />}
          label={messages.beatClock.confidence}
          value={confidenceLabel}
        />
        <MetricTile
          icon={<Waves size={16} />}
          label={messages.beatClock.phase}
          value={phaseLabel}
        />
      </div>

      <div className="audio-controls">
        <label className="audio-device-select">
          <span>{messages.beatClock.audioSource}</span>
          <select
            id="audio-source"
            name="audio-source"
            value={state.mode}
            onChange={(event) =>
              handleAudioSourceChange(event.currentTarget.value)
            }
          >
            <option value="system">{messages.beatClock.systemAudio}</option>
            <option value="live">{messages.beatClock.microphone}</option>
            <option value="simulator">{messages.beatClock.simulator}</option>
            <option value="idle">{messages.beatClock.off}</option>
          </select>
        </label>

        {state.mode === "live" ? (
          <label className="audio-device-select">
            <span>{messages.beatClock.audioInput}</span>
            <select
              id="audio-input-device"
              name="audio-input-device"
              value={beatClock.selectedDeviceId}
              onChange={(event) =>
                beatClock.setSelectedDeviceId(event.currentTarget.value)
              }
            >
              {beatClock.devices.length === 0 ? (
                <option value="">{messages.beatClock.noInputDevices}</option>
              ) : (
                beatClock.devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {translateRuntimeText(device.label, messages)}
                  </option>
                ))
              )}
            </select>
          </label>
        ) : (
          <div className="audio-source-summary">
            <span>{messages.beatClock.currentSource}</span>
            <strong>{sourceDetailLabel}</strong>
          </div>
        )}

        {state.mode === "live" ? (
          <button
            className="audio-refresh-button"
            type="button"
            onClick={() => void beatClock.refreshDevices()}
          >
            <RefreshCw size={16} />
            <span>{messages.beatClock.refresh}</span>
          </button>
        ) : null}

        <div className="beat-actions">
          <button type="button" onClick={beatClock.tap}>
            <Hand size={16} />
            <span>{messages.beatClock.tap}</span>
          </button>
          <button
            className={state.locked ? "selected" : ""}
            type="button"
            onClick={beatClock.toggleLock}
          >
            {state.locked ? <Unlock size={16} /> : <Lock size={16} />}
            <span>
              {state.locked
                ? messages.beatClock.unlock
                : messages.beatClock.lock}
            </span>
          </button>
        </div>
      </div>

      {showSystemAudioPermission ||
      showSystemAudioNoSignal ||
      showSystemAudioError ? (
        <div className="beat-permission-callout">
          <div>
            <strong>
              {showSystemAudioPermission
                ? messages.beatClock.permissionHelpTitle
                : showSystemAudioError
                  ? messages.beatClock.systemAudioErrorTitle
                  : messages.beatClock.noSignalHelpTitle}
            </strong>
            <p>
              {showSystemAudioPermission
                ? messages.beatClock.permissionHelpBody
                : showSystemAudioError
                  ? messages.beatClock.systemAudioErrorBody
                  : messages.beatClock.noSignalHelpBody}
            </p>
          </div>
          <div className="beat-callout-actions">
            {showSystemAudioPermission ? (
              <button
                type="button"
                onClick={() => void window.vjEngine?.openSystemAudioSettings()}
              >
                <Settings size={16} />
                <span>{messages.beatClock.openSystemSettings}</span>
              </button>
            ) : null}
            <button type="button" onClick={beatClock.retrySystemAudio}>
              <Volume2 size={16} />
              <span>{messages.beatClock.retrySystemAudio}</span>
            </button>
            {showSystemAudioNoSignal ? (
              <>
                <button
                  type="button"
                  onClick={() => void beatClock.startLive()}
                >
                  <Mic size={16} />
                  <span>{messages.beatClock.useMicrophoneInput}</span>
                </button>
                <button type="button" onClick={beatClock.startSimulator}>
                  <Waves size={16} />
                  <span>{messages.beatClock.useSimulatorFallback}</span>
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="band-grid" aria-label={messages.beatClock.frequencyBands}>
        <BandMeter label={messages.beatClock.low} value={state.bands.low} />
        <BandMeter label={messages.beatClock.mid} value={state.bands.mid} />
        <BandMeter label={messages.beatClock.high} value={state.bands.high} />
      </div>

      <label className="offset-control">
        <span>
          <SlidersHorizontal size={15} />
          {messages.beatClock.visualOffset}
        </span>
        <input
          id="visual-offset"
          name="visual-offset"
          type="range"
          min="-500"
          max="500"
          step="5"
          value={state.visualOffsetMs}
          onChange={(event) =>
            beatClock.setOffset(Number(event.currentTarget.value))
          }
        />
        <strong>{state.visualOffsetMs}ms</strong>
      </label>
    </section>
  );
}

function MetricTile({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="metric-tile">
      <span>{icon}</span>
      <em>{label}</em>
      <strong>{value}</strong>
    </div>
  );
}

function BandMeter({ label, value }: { label: string; value: number }) {
  return (
    <div className="band-meter">
      <span>{label}</span>
      <div>
        <i style={{ transform: `scaleX(${value})` }} />
      </div>
      <strong>{Math.round(value * 100)}</strong>
    </div>
  );
}
