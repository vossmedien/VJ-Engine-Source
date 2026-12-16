import {
  CircleStop,
  Link,
  ListRestart,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Unlink,
} from "lucide-react";
import type {
  EventSetPanelController,
  EventSetText,
  PreparationForm,
} from "./useEventSetPanelController";

type Model = EventSetPanelController;

export function EventSetConnection({ model }: { model: Model }) {
  const { busy, connected, locale, run, status, text } = model;
  return (
    <header className="event-set-connection">
      <div className="event-set-connection-copy">
        <div className="event-set-connection-title">
          <h2 id="event-set-curator-heading">{text.curator}</h2>
          <span className={connected ? "status-ready" : "status-idle"}>
            {connected ? text.connected : text.disconnected}
          </span>
        </div>
        <p>
          {connected
            ? status?.connection.deviceName || text.connected
            : text.noSets}
        </p>
      </div>
      <div className="event-set-toolbar">
        {!connected ? (
          <button
            disabled={busy || !window.vjEngine}
            type="button"
            onClick={() =>
              void run(() => window.vjEngine!.connectPlaylistCurator(locale))
            }
          >
            <Link size={16} />
            <span>{text.connect}</span>
          </button>
        ) : (
          <ConnectionActions model={model} />
        )}
      </div>
    </header>
  );
}

function ConnectionActions({ model }: { model: Model }) {
  const { busy, run, text } = model;
  return (
    <>
      <button
        disabled={busy}
        type="button"
        onClick={() => void run(() => window.vjEngine!.syncEventSets())}
      >
        <RefreshCw size={16} />
        <span>{text.sync}</span>
      </button>
      <button
        disabled={busy}
        type="button"
        onClick={() =>
          void run(() => window.vjEngine!.disconnectPlaylistCurator())
        }
      >
        <Unlink size={16} />
        <span>{text.disconnect}</span>
      </button>
    </>
  );
}

export function EventSetEmpty({ text }: { text: EventSetText }) {
  return (
    <div className="event-set-empty">
      <Link aria-hidden="true" size={20} />
      <span>{text.noSets}</span>
    </div>
  );
}

export function EventSetContent({ model }: { model: Model }) {
  return (
    <div className="event-set-content">
      <EventSetSource model={model} />
      <EventSetLive model={model} />
      <PreparationControls model={model} />
      {model.status?.preparation ? <PreparationProgress model={model} /> : null}
    </div>
  );
}

function EventSetSource({ model }: { model: Model }) {
  const { busy, effectiveSelectedSetId, selected, status, text } = model;
  return (
    <div className="event-set-source">
      <div className="event-set-selection">
        <label>
          <span>{text.selectSet}</span>
          <select
            value={effectiveSelectedSetId}
            onChange={(event) =>
              model.setSelectedSetId(event.currentTarget.value)
            }
          >
            {status?.sets.map((set) => (
              <option key={set.id} value={set.id}>
                {set.title} · {set.trackCount} {text.tracks} · {text.version}{" "}
                {set.latestVersionNumber}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={busy || !selected}
          type="button"
          onClick={model.activate}
        >
          <Play size={16} />
          <span>{text.activate}</span>
        </button>
      </div>
      <EventSetMode model={model} />
    </div>
  );
}

function EventSetMode({ model }: { model: Model }) {
  const { busy, run, status, text } = model;
  return (
    <div className="event-set-mode" role="group" aria-label={text.selectSet}>
      <button
        className={status?.state.mode === "manual" ? "active" : ""}
        type="button"
        disabled={busy}
        onClick={() =>
          void run(() => window.vjEngine!.setEventSetMode("manual"))
        }
      >
        {text.manual}
      </button>
      <button
        className={status?.state.mode === "spotify-live" ? "active" : ""}
        type="button"
        disabled={busy || !status?.connection.spotifyLiveEnabled}
        onClick={() =>
          void run(() => window.vjEngine!.setEventSetMode("spotify-live"))
        }
      >
        {text.spotify}
      </button>
    </div>
  );
}

function EventSetLive({ model }: { model: Model }) {
  const { status, text } = model;
  return (
    <div className="event-set-live">
      <div className="event-set-timeline">
        <TrackSlot
          label={text.current}
          text={text}
          track={status?.current ?? null}
        />
        <TrackSlot label={text.next} text={text} track={status?.next ?? null} />
        <div className="event-set-remaining">
          <span>{text.remaining}</span>
          <strong>{formatDuration(status?.remainingTrackMs ?? null)}</strong>
        </div>
      </div>
      <PlaybackControls model={model} />
    </div>
  );
}

function PlaybackControls({ model }: { model: Model }) {
  const { busy, run, selected, spotifyControlsEnabled, status, text } = model;
  const command = (manualDelta: -1 | 1, live: "previous" | "next") =>
    run(() =>
      status?.state.mode === "manual"
        ? window.vjEngine!.stepEventSet(manualDelta)
        : window.vjEngine!.controlEventSetPlayback(live),
    );
  return (
    <div className="event-set-playback" role="group" aria-label={text.current}>
      <IconCommand
        icon={<SkipBack size={18} />}
        label={text.previous}
        disabled={busy || !selected}
        onClick={() => void command(-1, "previous")}
      />
      <IconCommand
        icon={<Play size={18} />}
        label={text.start}
        disabled={busy || !selected || !spotifyControlsEnabled}
        onClick={() =>
          void run(() => window.vjEngine!.controlEventSetPlayback("start-set"))
        }
      />
      <IconCommand
        icon={<Pause size={18} />}
        label={text.pause}
        disabled={busy || !spotifyControlsEnabled}
        onClick={() =>
          void run(() => window.vjEngine!.controlEventSetPlayback("pause"))
        }
      />
      <IconCommand
        icon={<ListRestart size={18} />}
        label={text.continue}
        disabled={busy || !spotifyControlsEnabled}
        onClick={() =>
          void run(() => window.vjEngine!.controlEventSetPlayback("resume"))
        }
      />
      <IconCommand
        icon={<SkipForward size={18} />}
        label={text.forward}
        disabled={busy || !selected}
        onClick={() => void command(1, "next")}
      />
    </div>
  );
}

function PreparationControls({ model }: { model: Model }) {
  const { busy, preparation: form, status, text } = model;
  return (
    <div className="event-set-preparation">
      <NumberField
        label={text.targetPerTrack}
        min={1}
        max={6}
        value={form.targetPerTrack}
        onChange={form.setTargetPerTrack}
      />
      <NumberField
        label={text.poolTarget}
        min={1}
        max={100}
        value={form.poolTarget}
        onChange={form.setPoolTarget}
      />
      <CheckField
        label={text.includeAi}
        checked={form.includeAi}
        onChange={form.setIncludeAi}
      />
      {form.includeAi ? <AiPreparationFields form={form} text={text} /> : null}
      <button
        disabled={busy || !status?.state.activeVersionId || form.invalid}
        type="button"
        onClick={model.prepare}
      >
        <RefreshCw size={16} />
        <span>{text.prepare}</span>
      </button>
    </div>
  );
}

function AiPreparationFields({
  form,
  text,
}: {
  form: PreparationForm;
  text: EventSetText;
}) {
  return (
    <>
      <NumberField
        label={text.aiBudget}
        min={0}
        step={0.01}
        value={form.aiBudgetUsd}
        onChange={form.setAiBudgetUsd}
      />
      <CheckField
        label={text.confirmCost}
        checked={form.aiCostConfirmed}
        onChange={form.setAiCostConfirmed}
      />
    </>
  );
}

function PreparationProgress({ model }: { model: Model }) {
  const preparation = model.status!.preparation!;
  const { busy, run, text } = model;
  const running = preparation.status === "running";
  const operation = running
    ? () => window.vjEngine!.cancelEventSetPreparation(preparation.id)
    : () => window.vjEngine!.resumeEventSetPreparation(preparation.id);
  return (
    <div className="event-set-progress">
      <Progress
        label={text.coverage}
        current={preparation.readyTracks}
        total={preparation.totalTracks}
      />
      <Progress
        label={text.pool}
        current={preparation.poolReady}
        total={preparation.config.poolTarget}
      />
      <span>
        {text.offlineReady}:{" "}
        <strong>{preparation.offlineReady ? "100%" : "--"}</strong>
      </span>
      <div className="event-set-progress-actions">
        <button
          type="button"
          disabled={busy || (!running && preparation.status === "ready")}
          onClick={() => void run(operation)}
        >
          {running ? <CircleStop size={16} /> : <ListRestart size={16} />}
          <span>{running ? text.cancel : text.resume}</span>
        </button>
      </div>
    </div>
  );
}

function TrackSlot({
  label,
  text,
  track,
}: {
  label: string;
  text: EventSetText;
  track: EventSetRuntimeTrack | null;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{track?.title ?? text.unavailable}</strong>
      <small>
        {track
          ? `${track.artist} · ${track.matchQuality === "fallback" ? text.fallback : text.exact}`
          : ""}
      </small>
    </div>
  );
}

function Progress({
  label,
  current,
  total,
}: {
  label: string;
  current: number;
  total: number;
}) {
  const value = total ? Math.min(100, Math.round((current / total) * 100)) : 0;
  return (
    <label>
      <span>
        {label}{" "}
        <strong>
          {current}/{total}
        </strong>
      </span>
      <progress max="100" value={value}>
        {value}%
      </progress>
    </label>
  );
}

function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label>
      <span>{props.label}</span>
      <input
        type="number"
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step}
        onChange={(event) => props.onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

function CheckField(props: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="event-set-check">
      <input
        checked={props.checked}
        type="checkbox"
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

function IconCommand(props: {
  icon: React.ReactNode;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={props.label}
      disabled={props.disabled}
      title={props.label}
      type="button"
      onClick={props.onClick}
    >
      {props.icon}
    </button>
  );
}

function formatDuration(milliseconds: number | null): string {
  if (milliseconds === null) return "--:--";
  const seconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
