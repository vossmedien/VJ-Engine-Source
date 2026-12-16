import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileUp,
  FolderOpen,
  ListChecks,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n";
import { formatText } from "./operationFeedbackLogic";
import { trackLabel, trackMetaLabel } from "./remoteTrackProviderPanelLogic";

type Props = {
  messages: Messages;
};

const BRIDGE_SOURCE_IDS = new Set([
  "ableton-live",
  "alphatheta-link",
  "stagelinq",
  "generic-osc",
  "generic-websocket",
]);

export function MusicSourcesPanel({ messages }: Props) {
  const [status, setStatus] = useState<TrackProvidersStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!window.vjEngine) return;
    const next = await window.vjEngine.getTrackProviderStatus();
    setStatus(next);
    setError("");
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void load().catch((cause) => {
        if (active) setError(publicError(cause));
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [load]);

  const execute = useCallback(
    async (operation: () => Promise<void>) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        await operation();
        await load();
      } catch (cause) {
        setError(publicError(cause));
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  const playbackSources = status?.playbackSources ?? [];
  const sourceSelectionValue =
    status?.selection?.mode === "manual"
      ? (status.selection.selectedSourceId ?? "auto")
      : "auto";
  const selectedSource =
    playbackSources.find((source) => source.authoritative) ??
    playbackSources.find((source) => source.id === sourceSelectionValue) ??
    null;
  const manual = status?.manualSetlist;
  const visualPlan = status?.visualPlan;
  const sourcePlan = selectedSource?.upcomingTracks ?? [];
  const usesSourcePlan = sourcePlan.length > 0;
  const planTracks = usesSourcePlan ? sourcePlan : (manual?.tracks ?? []);
  const activePlanIndex = usesSourcePlan ? 0 : (manual?.activeIndex ?? 0);
  const planStartIndex = Math.max(0, activePlanIndex - 1);
  const visiblePlan = planTracks.slice(planStartIndex, planStartIndex + 8);
  const currentTrack = selectedSource?.currentTrack;
  const loadedTrack = selectedSource?.loadedTracks?.find(
    (track) => track.id !== currentTrack?.id && !track.isOnAir,
  );
  const planTrack = planTracks[activePlanIndex];

  const selectSource = (value: string) =>
    execute(async () => {
      await window.vjEngine?.setTrackSourceSelection(
        value === "auto"
          ? { mode: "auto" }
          : { mode: "manual", sourceId: value },
      );
      setNotice(messages.operations.trackSourceSelected);
    });

  const importPlan = () =>
    execute(async () => {
      const result = await window.vjEngine?.importTrackPlanFile();
      if (!result || (!result.ok && result.canceled)) return;
      if (!result.ok) throw new Error(importError(result.error, messages));
      setNotice(
        formatText(messages.operations.trackPlanImported, {
          count: result.imported ?? 0,
          file: result.fileName ?? result.sourceLabel ?? "",
        }),
      );
    });

  const clearPlan = () =>
    execute(async () => {
      const result = await window.vjEngine?.clearTrackPlan();
      if (result && !result.ok)
        throw new Error(importError(result.error, messages));
      setNotice(messages.operations.trackPlanCleared);
    });

  const openBridgeFolder = () =>
    execute(async () => {
      const result = await window.vjEngine?.openTrackSourceBridgeFolder();
      if (!result?.ok)
        throw new Error(result?.error || "bridge_folder_missing");
      setNotice(messages.operations.trackSourceBridgeOpened);
    });

  const prepareVisualPlan = () =>
    execute(async () => {
      const plan = await window.vjEngine?.prepareTrackVisualPlan();
      if (!plan) return;
      setNotice(
        formatText(messages.operations.trackVisualPlanPrepared, {
          ready: plan.readyTracks,
          total: plan.totalTracks,
        }),
      );
    });

  const setPlanPosition = (payload: {
    direction?: "previous" | "next";
    index?: number;
  }) =>
    execute(async () => {
      const result = await window.vjEngine?.setActiveTrackPlanTrack(payload);
      if (!result?.ok) {
        throw new Error(messages.operations.setlistTrackNotFound);
      }
      setNotice(messages.operations.setlistActiveChanged);
    });

  return (
    <section
      className="music-sources-panel"
      aria-labelledby="music-sources-heading"
    >
      <div className="panel-heading">
        <div>
          <h2 id="music-sources-heading">{messages.operations.trackSources}</h2>
          <p>{messages.operations.trackSourcesHint}</p>
        </div>
        <button
          className="panel-icon-button"
          disabled={busy}
          onClick={() => void load()}
          title={messages.remote.actions.refreshLibrary}
          type="button"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="music-source-toolbar">
        <label>
          <span>{messages.operations.trackSourceSelect}</span>
          <select
            disabled={busy || !window.vjEngine}
            value={sourceSelectionValue}
            onChange={(event) => void selectSource(event.currentTarget.value)}
          >
            <option value="auto">{messages.operations.trackSourceAuto}</option>
            {playbackSources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.name} - {sourceHealthLabel(source.health, messages)}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={busy || !window.vjEngine}
          onClick={() => void importPlan()}
          type="button"
        >
          <FileUp size={16} />
          <span>{messages.operations.trackSourceImportFile}</span>
        </button>
        <button
          className="danger"
          disabled={busy || !manual?.configured}
          onClick={() => void clearPlan()}
          title={messages.operations.setlistClear}
          type="button"
        >
          <Trash2 size={16} />
        </button>
      </div>

      <div className="music-source-horizons">
        <TrackHorizon
          label={messages.operations.trackSourceCurrent}
          track={currentTrack}
          empty={messages.operations.trackNoTrack}
        />
        <TrackHorizon
          label={messages.operations.trackSourceLoaded}
          track={loadedTrack}
          empty={messages.operations.trackNoTrack}
        />
        <TrackHorizon
          label={messages.operations.trackSourcePlan}
          track={planTrack}
          empty={messages.operations.trackSourcePlanEmpty}
        />
      </div>

      <div className="music-source-diagnostics">
        <div>
          <span>
            {selectedSource?.name ?? messages.operations.trackSourceNone}
          </span>
          <strong>{sourceHealthLabel(selectedSource?.health, messages)}</strong>
        </div>
        <p>
          {selectedSource?.error ||
            selectedSource?.setupHint ||
            messages.operations.trackSourceAutoHint}
        </p>
        {selectedSource && BRIDGE_SOURCE_IDS.has(selectedSource.id) ? (
          <button
            className="music-source-bridge-button"
            disabled={busy || !window.vjEngine}
            onClick={() => void openBridgeFolder()}
            type="button"
          >
            <FolderOpen size={16} />
            <span>{messages.operations.trackSourceOpenBridge}</span>
          </button>
        ) : null}
        {selectedSource?.observability ? (
          <dl>
            <div>
              <dt>{messages.operations.trackSourceLatency}</dt>
              <dd>{selectedSource.observability.pollLatencyMs} ms</dd>
            </div>
            <div>
              <dt>{messages.operations.trackSourceSignalAge}</dt>
              <dd>{formatAge(selectedSource.observability.eventAgeMs)}</dd>
            </div>
            <div>
              <dt>{messages.operations.trackSourceFailures}</dt>
              <dd>{selectedSource.observability.consecutiveFailures}</dd>
            </div>
            <div>
              <dt>{messages.operations.trackSourceSetup}</dt>
              <dd>
                {
                  messages.operations.trackSourceLifecycle[
                    selectedSource.observability.lifecycle
                  ]
                }
              </dd>
            </div>
          </dl>
        ) : null}
      </div>

      <div className="music-plan-heading">
        <div>
          <span>{messages.operations.trackSourceImportedPlan}</span>
          <strong>
            {planTracks.length
              ? `${usesSourcePlan ? selectedSource?.name : manual?.sourceLabel} - ${planTracks.length}`
              : messages.operations.setlistEmpty}
          </strong>
        </div>
        <div>
          <button
            disabled={
              busy ||
              usesSourcePlan ||
              !manual?.configured ||
              activePlanIndex <= 0
            }
            onClick={() => void setPlanPosition({ direction: "previous" })}
            title={messages.operations.setlistPrevious}
            type="button"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            disabled={
              busy ||
              usesSourcePlan ||
              !manual?.configured ||
              activePlanIndex >= planTracks.length - 1
            }
            onClick={() => void setPlanPosition({ direction: "next" })}
            title={messages.operations.setlistNext}
            type="button"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="music-visual-plan">
        <div>
          <span>{messages.operations.trackVisualPlan}</span>
          <strong>
            {formatText(messages.operations.trackVisualPlanReady, {
              ready: visualPlan?.readyTracks ?? 0,
              total: visualPlan?.totalTracks ?? 0,
            })}
          </strong>
        </div>
        <button
          disabled={busy || !visualPlan?.totalTracks || !window.vjEngine}
          onClick={() => void prepareVisualPlan()}
          type="button"
        >
          <ListChecks size={16} />
          <span>{messages.operations.trackVisualPlanPrepare}</span>
        </button>
      </div>

      {visiblePlan.length ? (
        <ol className="music-plan-list">
          {visiblePlan.map((track, offset) => {
            const index = planStartIndex + offset;
            const active = !usesSourcePlan && index === activePlanIndex;
            const meta = trackMetaLabel(track, messages);
            return (
              <li
                className={active ? "active" : undefined}
                key={`${track.id}:${index}`}
              >
                <button
                  disabled={busy || active}
                  onClick={() => void setPlanPosition({ index })}
                  type="button"
                >
                  <span>{index + 1}</span>
                  <strong>{trackLabel(track)}</strong>
                  {meta ? <em>{meta}</em> : null}
                  {active ? <Check size={16} /> : null}
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}

      {notice ? <p className="music-source-notice">{notice}</p> : null}
      {error ? <p className="music-source-error">{error}</p> : null}
    </section>
  );
}

function TrackHorizon({
  empty,
  label,
  track,
}: {
  empty: string;
  label: string;
  track: TrackTimelineItem | null | undefined;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{track ? trackLabel(track) : empty}</strong>
    </div>
  );
}

function sourceHealthLabel(
  health:
    | NonNullable<TrackProvidersStatus["playbackSources"]>[number]["health"]
    | undefined,
  messages: Messages,
) {
  if (health === "ready") return messages.operations.trackSourceHealthReady;
  if (health === "idle") return messages.operations.trackSourceHealthIdle;
  if (health === "needs-setup")
    return messages.operations.trackSourceHealthNeedsSetup;
  if (health === "error") return messages.operations.trackSourceHealthError;
  return messages.operations.trackSourceHealthOffline;
}

function importError(error: string | undefined, messages: Messages) {
  if (error === "track_plan_file_too_large")
    return messages.operations.trackPlanTooLarge;
  if (error === "track_plan_xml_unsupported")
    return messages.operations.trackPlanUnsupported;
  if (error === "track_plan_no_tracks" || error === "setlist_no_tracks") {
    return messages.operations.trackPlanNoTracks;
  }
  return messages.operations.trackPlanImportFailed;
}

function publicError(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

function formatAge(value: number | undefined): string {
  if (value === undefined) return "--";
  if (value < 1_000) return `${Math.round(value)} ms`;
  return `${Math.round(value / 1_000)} s`;
}
