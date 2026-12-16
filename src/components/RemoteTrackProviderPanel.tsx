import {
  Check,
  ChevronLeft,
  ChevronRight,
  ListMusic,
  Music2,
  Radio,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import {
  fetchTrackJson,
  postSchedulerTrackContext,
  schedulerContextFromRecognizedTrack,
  setlistTrackPreview,
  shazamKitStatusLabel,
  trackContextPresetIds,
  trackLabel,
  trackMetaLabel,
  type PregenerationPayload,
  type SetlistPayload,
  type ShazamRecognitionPayload,
  type TrackProviderPayload,
} from "./remoteTrackProviderPanelLogic";
import { RemoteTrackPregenerationStatus } from "./RemoteTrackPregenerationStatus";

type Props = {
  messages: Messages;
  playlistClips?: MediaClip[];
  token: string;
  trackPregenerationRuns?: TrackPregenerationRunStatus[];
};

const EMPTY_CONTEXTS: TrackProvidersStatus["songContexts"] = [];

export function RemoteTrackProviderPanel({
  messages,
  playlistClips = [],
  token,
  trackPregenerationRuns = [],
}: Props) {
  const [status, setStatus] = useState<TrackProvidersStatus | null>(null);
  const [setlistText, setSetlistText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [includeAi, setIncludeAi] = useState(false);
  const contexts = status?.songContexts ?? EMPTY_CONTEXTS;
  const context = contexts[0] ?? null;
  const presets = useMemo(() => trackContextPresetIds(context), [context]);
  const load = useCallback(async () => {
    if (!token) return;
    const result = await fetchTrackJson<TrackProviderPayload>(
      `/api/track-sources/status?token=${encodeURIComponent(token)}`,
    );
    if (!result.ok) throw new Error(result.error);
    setStatus(result.status);
    setError("");
  }, [token]);

  useEffect(() => {
    let active = true;
    const refresh = () =>
      void load().catch((cause) => {
        if (active) setError(publicError(cause));
      });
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

  const setlistRequest = useCallback(
    async (
      method: "POST" | "DELETE",
      body?: Record<string, unknown>,
      suffix = "",
    ) => {
      const result = await fetchTrackJson<SetlistPayload>(
        `/api/track-sources/manual-setlist${suffix}?token=${encodeURIComponent(token)}`,
        {
          body: body ? JSON.stringify(body) : undefined,
          headers: body ? { "content-type": "application/json" } : undefined,
          method,
        },
      );
      if (!result.ok) throw new Error(result.error);
      if (!result.result.ok)
        throw new Error(result.result.error ?? "setlist_failed");
    },
    [token],
  );

  const selectSource = useCallback(
    async (value: string) => {
      const result = await fetchTrackJson<SetlistPayload>(
        `/api/track-sources/selection?token=${encodeURIComponent(token)}`,
        {
          body: JSON.stringify(
            value === "auto"
              ? { mode: "auto" }
              : { mode: "manual", sourceId: value },
          ),
          headers: { "content-type": "application/json" },
          method: "POST",
        },
      );
      if (!result.ok) throw new Error(result.error);
      if (!result.result.ok)
        throw new Error(result.result.error ?? "source_selection_failed");
    },
    [token],
  );

  const recognize = () =>
    execute(async () => {
      const result = await fetchTrackJson<ShazamRecognitionPayload>(
        `/api/track-sources/shazamkit/recognize-once?token=${encodeURIComponent(token)}`,
        { method: "POST" },
      );
      if (!result.ok) throw new Error(result.error);
      if (!result.result.ok) throw new Error(result.result.error);
      const applied = await postSchedulerTrackContext(
        token,
        schedulerContextFromRecognizedTrack(result.result.track),
      );
      if (!applied.ok) throw new Error(applied.error);
      setNotice(
        `${messages.operations.shazamKitRecognized}: ${trackLabel(result.result.track)}`,
      );
    });

  const pregenerate = () =>
    execute(async () => {
      const result = await fetchTrackJson<PregenerationPayload>(
        `/api/track-pregeneration/runs?token=${encodeURIComponent(token)}`,
        {
          body: JSON.stringify({
            aiPresetIds: presets,
            aiSeconds: 8,
            confirmedCost: includeAi,
            includeAi,
            includeDiscovery: true,
            maxTracks: 5,
            mock: !includeAi,
          }),
          headers: { "content-type": "application/json" },
          method: "POST",
        },
      );
      if (!result.ok) throw new Error(result.error);
      setNotice(messages.operations.trackPregenerationStarted);
    });

  const applyContext = () =>
    execute(async () => {
      if (!context) return;
      const applied = await postSchedulerTrackContext(token, {
        ...context,
        artist: context.artist,
        id: context.id,
      });
      if (!applied.ok) throw new Error(applied.error);
      setNotice(messages.operations.trackContextApplied);
    });

  const manual = status?.manualSetlist;
  const source = status?.curatorLive;
  const playbackSources = status?.playbackSources ?? [];
  const authoritativeSource = playbackSources.find(
    (candidate) => candidate.authoritative,
  );
  const sourceSelectionValue =
    status?.selection?.mode === "manual"
      ? (status.selection.selectedSourceId ?? "auto")
      : "auto";
  const activeSourceName = authoritativeSource
    ? authoritativeSource.name
    : source?.connected
      ? "Playlist Curator"
      : messages.operations.trackSourceNone;
  const sourcePlanTracks =
    authoritativeSource?.upcomingTracks.slice(0, 5) ?? [];
  const setlistTracks = setlistTrackPreview(manual);
  return (
    <section className="remote-track-card">
      <div className="remote-track-heading">
        <div>
          <span>{messages.operations.trackSources}</span>
          <strong>{activeSourceName}</strong>
        </div>
        <button
          disabled={busy}
          onClick={() => void load()}
          title={messages.remote.actions.refreshLibrary}
          type="button"
        >
          <RefreshCw size={15} />
        </button>
      </div>

      <div className="remote-track-source-select">
        <label>
          <span>{messages.operations.trackSourceSelect}</span>
          <select
            disabled={busy}
            value={sourceSelectionValue}
            onChange={(event) =>
              void execute(() => selectSource(event.currentTarget.value))
            }
          >
            <option value="auto">{messages.operations.trackSourceAuto}</option>
            {playbackSources.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
        </label>
        <p>{messages.operations.trackSourceAutoHint}</p>
      </div>

      <div className="remote-track-source-list">
        {playbackSources.map((candidate) => (
          <article
            className={candidate.authoritative ? "active" : undefined}
            key={candidate.id}
          >
            <span>
              <Music2 size={15} />
              {candidate.name}
            </span>
            <strong>{sourceHealthLabel(candidate.health, messages)}</strong>
            <em>
              {candidate.currentTrack
                ? trackLabel(candidate.currentTrack)
                : candidate.setupHint}
            </em>
          </article>
        ))}
      </div>

      <div className="remote-track-provider-grid">
        <article>
          <span>
            <ListMusic size={15} />
            Playlist Curator
          </span>
          <strong>
            {source?.enabled
              ? messages.operations.configured
              : messages.operations.trackContextEmpty}
          </strong>
          <em>
            {source?.currentTrack
              ? trackLabel(source.currentTrack)
              : messages.operations.trackNoTrack}
          </em>
        </article>
        <article>
          <span>
            <Radio size={15} />
            ShazamKit
          </span>
          <strong>{shazamKitStatusLabel(status?.shazamkit, messages)}</strong>
          <em>
            {status?.shazamkit.note ?? messages.operations.shazamKitFallback}
          </em>
          <button
            disabled={busy || !status?.shazamkit.canAttemptRecognition}
            onClick={() => void recognize()}
            type="button"
          >
            {messages.operations.shazamKitRecognize}
          </button>
        </article>
      </div>

      <div className="remote-track-horizons">
        <div>
          <span>{messages.operations.trackSourceCurrent}</span>
          <strong>
            {authoritativeSource?.currentTrack
              ? trackLabel(authoritativeSource.currentTrack)
              : messages.operations.trackNoTrack}
          </strong>
        </div>
        <div>
          <span>{messages.operations.trackSourceLoaded}</span>
          <strong>
            {authoritativeSource?.loadedTracks?.[0]
              ? trackLabel(authoritativeSource.loadedTracks[0])
              : messages.operations.trackNoTrack}
          </strong>
        </div>
        <div>
          <span>{messages.operations.trackSourcePlan}</span>
          <strong>
            {sourcePlanTracks[0]
              ? trackLabel(sourcePlanTracks[0])
              : messages.operations.trackSourcePlanEmpty}
          </strong>
        </div>
      </div>

      {sourcePlanTracks.length ? (
        <ol className="remote-track-upcoming remote-track-source-plan">
          {sourcePlanTracks.map((track, index) => (
            <li key={track.id}>
              <span>
                {messages.operations.trackSourcePlan} {index + 1}
              </span>
              <strong>{trackLabel(track)}</strong>
              <TrackMeta messages={messages} track={track} />
            </li>
          ))}
        </ol>
      ) : null}

      <details className="remote-track-manual">
        <summary>
          <Settings2 size={15} />
          <span>{messages.operations.manualSetlistTitle}</span>
        </summary>
        <div className="remote-track-setlist">
          <label>
            <span>
              {manual?.configured
                ? messages.operations.setlistReady
                : messages.operations.setlistEmpty}
            </span>
            <textarea
              placeholder={messages.operations.setlistPlaceholder}
              value={setlistText}
              onChange={(event) => setSetlistText(event.currentTarget.value)}
            />
          </label>
          <div>
            <button
              disabled={busy || !setlistText.trim()}
              type="button"
              onClick={() =>
                void execute(async () => {
                  await setlistRequest("POST", { text: setlistText });
                  setSetlistText("");
                  setNotice(messages.operations.setlistImported);
                })
              }
            >
              {messages.operations.setlistImport}
            </button>
            <button
              disabled={busy || !manual?.configured}
              type="button"
              onClick={() => void execute(() => setlistRequest("DELETE"))}
            >
              {messages.operations.setlistClear}
            </button>
          </div>
          <div className="remote-track-setlist-controls">
            <StepButton
              direction="previous"
              disabled={busy || !manual?.configured}
              messages={messages}
              run={(direction) =>
                execute(() => setlistRequest("POST", { direction }, "/active"))
              }
            />
            <StepButton
              direction="next"
              disabled={busy || !manual?.configured}
              messages={messages}
              run={(direction) =>
                execute(() => setlistRequest("POST", { direction }, "/active"))
              }
            />
          </div>
        </div>

        {setlistTracks.length ? (
          <ol className="remote-track-upcoming">
            {setlistTracks.map(({ index, track }) => (
              <li
                className={index === manual?.activeIndex ? "active" : undefined}
                key={track.id}
              >
                <span>
                  {index === manual?.activeIndex
                    ? messages.operations.setlistActive
                    : messages.operations.setlistUpcoming}
                </span>
                <strong>{trackLabel(track)}</strong>
                <TrackMeta messages={messages} track={track} />
                <button
                  disabled={busy || index === manual?.activeIndex}
                  type="button"
                  onClick={() =>
                    void execute(() =>
                      setlistRequest("POST", { index }, "/active"),
                    )
                  }
                >
                  <Check size={14} />
                  <span>{messages.operations.setlistUseTrack}</span>
                </button>
              </li>
            ))}
          </ol>
        ) : null}
      </details>

      <div className="remote-track-now">
        <span>
          {context
            ? messages.operations.trackContextReady
            : messages.operations.trackContextEmpty}
        </span>
        <strong>
          {context?.summary ?? messages.operations.trackContextEmpty}
        </strong>
        <div className="remote-track-context-actions">
          <label className="remote-track-ai-toggle">
            <input
              checked={includeAi}
              disabled={busy}
              type="checkbox"
              onChange={(event) => setIncludeAi(event.currentTarget.checked)}
            />
            <span>{messages.operations.trackPregenerationAi}</span>
          </label>
          <button
            disabled={busy || !context}
            onClick={() => void applyContext()}
            type="button"
          >
            {messages.operations.trackContextApply}
          </button>
          <button
            disabled={busy || !context}
            onClick={() => void pregenerate()}
            type="button"
          >
            {messages.operations.trackPregenerationStart}
          </button>
        </div>
      </div>
      <RemoteTrackPregenerationStatus
        messages={messages}
        playlistClips={playlistClips}
        runs={trackPregenerationRuns}
      />
      {notice ? <p className="remote-ai-note">{notice}</p> : null}
      {error ? <p className="remote-error">{error}</p> : null}
    </section>
  );
}

function StepButton(props: {
  direction: "previous" | "next";
  disabled: boolean;
  messages: Messages;
  run: (direction: "previous" | "next") => Promise<void>;
}) {
  const label =
    props.direction === "previous"
      ? props.messages.operations.setlistPrevious
      : props.messages.operations.setlistNext;
  return (
    <button
      disabled={props.disabled}
      title={label}
      type="button"
      onClick={() => void props.run(props.direction)}
    >
      {props.direction === "previous" ? (
        <ChevronLeft size={15} />
      ) : (
        <ChevronRight size={15} />
      )}
      <span>{label}</span>
    </button>
  );
}

function TrackMeta({
  messages,
  track,
}: {
  messages: Messages;
  track: TrackTimelineItem;
}) {
  const label = trackMetaLabel(track, messages);
  return label ? <em className="remote-track-meta">{label}</em> : null;
}

function publicError(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

function sourceHealthLabel(
  health: NonNullable<
    TrackProvidersStatus["playbackSources"]
  >[number]["health"],
  messages: Messages,
) {
  if (health === "ready") return messages.operations.trackSourceHealthReady;
  if (health === "idle") return messages.operations.trackSourceHealthIdle;
  if (health === "needs-setup")
    return messages.operations.trackSourceHealthNeedsSetup;
  if (health === "error") return messages.operations.trackSourceHealthError;
  return messages.operations.trackSourceHealthOffline;
}
