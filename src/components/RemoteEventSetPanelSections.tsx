import {
  CircleStop,
  Link,
  ListRestart,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { ReactNode } from "react";
import type {
  EventSetText,
  PreparationForm,
} from "./useEventSetPanelController";
import type { RemoteEventSetController } from "./useRemoteEventSetController";

type Model = RemoteEventSetController;

export function RemoteEventSetConnection({ model }: { model: Model }) {
  const connected = Boolean(model.status?.connection.connected);
  return (
    <>
      <header className="remote-event-set-header">
        <h2 id="remote-event-set-title">{model.text.nav}</h2>
        <span className={connected ? "ready" : "idle"}>
          {connected ? model.text.connected : model.text.disconnected}
        </span>
      </header>
      <div className="remote-event-set-actions">
        {!connected ? (
          <Action
            icon={<Link size={16} />}
            label={model.text.connect}
            disabled={model.busy}
            onClick={() => void model.run("connect", { locale: model.locale })}
          />
        ) : (
          <Action
            icon={<RefreshCw size={16} />}
            label={model.text.sync}
            disabled={model.busy}
            onClick={() => void model.run("sync")}
          />
        )}
      </div>
    </>
  );
}

export function RemoteEventSetBody({ model }: { model: Model }) {
  return (
    <>
      <SetSelection model={model} />
      <ModeSelection model={model} />
      <TrackStatus model={model} />
      <Transport model={model} />
      <PreparationControls model={model} />
      {model.status?.preparation ? <PreparationProgress model={model} /> : null}
    </>
  );
}

function SetSelection({ model }: { model: Model }) {
  const { busy, effectiveId, selected, status, text } = model;
  return (
    <div className="remote-event-set-select">
      <label>
        <span>{text.selectSet}</span>
        <select
          value={effectiveId}
          onChange={(event) => model.setSelectedId(event.currentTarget.value)}
        >
          {!status?.sets.length ? (
            <option value="">{text.noSets}</option>
          ) : null}
          {status?.sets.map((set) => (
            <option key={set.id} value={set.id}>
              {set.title} · {set.trackCount} {text.tracks}
            </option>
          ))}
        </select>
      </label>
      <Action
        icon={<Play size={16} />}
        label={text.activate}
        disabled={busy || !selected}
        onClick={model.activate}
      />
    </div>
  );
}

function ModeSelection({ model }: { model: Model }) {
  const { busy, mode, run, status, text } = model;
  return (
    <div
      className="remote-event-set-mode"
      role="group"
      aria-label={text.selectSet}
    >
      <button
        className={mode === "manual" ? "active" : ""}
        disabled={busy}
        type="button"
        onClick={() => void run("mode", { mode: "manual" })}
      >
        {text.manual}
      </button>
      <button
        className={mode === "spotify-live" ? "active" : ""}
        disabled={busy || !status?.connection.spotifyLiveEnabled}
        type="button"
        onClick={() => void run("mode", { mode: "spotify-live" })}
      >
        {text.spotify}
      </button>
    </div>
  );
}

function TrackStatus({ model }: { model: Model }) {
  return (
    <div className="remote-event-set-tracks">
      <Track label={model.text.current} track={model.status?.current ?? null} />
      <Track label={model.text.next} track={model.status?.next ?? null} />
    </div>
  );
}

function Transport({ model }: { model: Model }) {
  const { busy, mode, run, selected, status, text } = model;
  const step = (delta: -1 | 1, action: "previous" | "next") =>
    run(
      mode === "manual" ? "step" : "playback",
      mode === "manual" ? { delta } : { action },
    );
  return (
    <div className="remote-event-set-transport">
      <Icon
        label={text.previous}
        icon={<SkipBack size={19} />}
        disabled={busy}
        onClick={() => void step(-1, "previous")}
      />
      <Icon
        label={text.start}
        icon={<Play size={19} />}
        disabled={busy || !selected || !status?.connection.spotifyLiveEnabled}
        onClick={() => void run("playback", { action: "start-set" })}
      />
      <Icon
        label={text.pause}
        icon={<Pause size={19} />}
        disabled={busy || mode !== "spotify-live"}
        onClick={() => void run("playback", { action: "pause" })}
      />
      <Icon
        label={text.continue}
        icon={<ListRestart size={19} />}
        disabled={busy || mode !== "spotify-live"}
        onClick={() => void run("playback", { action: "resume" })}
      />
      <Icon
        label={text.forward}
        icon={<SkipForward size={19} />}
        disabled={busy}
        onClick={() => void step(1, "next")}
      />
    </div>
  );
}

function PreparationControls({ model }: { model: Model }) {
  const { busy, preparation: form, status, text } = model;
  return (
    <div className="remote-event-set-prep">
      <NumberField
        label={text.targetPerTrack}
        min={1}
        max={8}
        value={form.targetPerTrack}
        onChange={form.setTargetPerTrack}
      />
      <NumberField
        label={text.poolTarget}
        min={0}
        max={100}
        value={form.poolTarget}
        onChange={form.setPoolTarget}
      />
      <CheckField
        label={text.includeAi}
        checked={form.includeAi}
        onChange={form.setIncludeAi}
      />
      {form.includeAi ? <AiFields form={form} text={text} /> : null}
      <Action
        icon={<RefreshCw size={16} />}
        label={text.prepare}
        disabled={busy || !status?.state.activeVersionId || form.invalid}
        onClick={model.prepare}
      />
    </div>
  );
}

function AiFields({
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
        max={1000}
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
  const running = preparation.status === "running";
  const canResume =
    preparation.status === "cancelled" || preparation.status === "error";
  return (
    <div className="remote-event-set-progress">
      <Progress
        label={model.text.coverage}
        current={preparation.readyTracks}
        total={preparation.totalTracks}
      />
      <Progress
        label={model.text.pool}
        current={preparation.poolReady}
        total={preparation.config.poolTarget}
      />
      <strong>
        {preparation.offlineReady
          ? model.text.offlineReady
          : preparation.status}
      </strong>
      {running ? (
        <Action
          icon={<CircleStop size={16} />}
          label={model.text.cancel}
          disabled={model.busy}
          onClick={() =>
            void model.run(`preparations/${preparation.id}/cancel`)
          }
        />
      ) : null}
      {canResume ? (
        <Action
          icon={<ListRestart size={16} />}
          label={model.text.resume}
          disabled={model.busy}
          onClick={() =>
            void model.run(`preparations/${preparation.id}/resume`)
          }
        />
      ) : null}
    </div>
  );
}

function Action(props: {
  icon: ReactNode;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button disabled={props.disabled} type="button" onClick={props.onClick}>
      {props.icon}
      <span>{props.label}</span>
    </button>
  );
}

function Icon(props: {
  icon: ReactNode;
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

function Track({
  label,
  track,
}: {
  label: string;
  track: EventSetRuntimeTrack | null;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{track?.title ?? "-"}</strong>
      <small>{track?.artist ?? ""}</small>
    </div>
  );
}

function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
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
    <label className="remote-event-set-check">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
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
  const value =
    total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  return (
    <label>
      <span>
        {label} · {current}/{total}
      </span>
      <progress value={value} max={100} />
    </label>
  );
}
