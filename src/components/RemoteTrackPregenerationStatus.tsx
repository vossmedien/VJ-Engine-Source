import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { buildTrackPregenerationSummary } from "./trackPregenerationSummary";

type RemoteTrackPregenerationStatusProps = {
  messages: Messages;
  playlistClips: MediaClip[];
  runs: TrackPregenerationRunStatus[];
};

export function RemoteTrackPregenerationStatus({
  messages,
  playlistClips,
  runs,
}: RemoteTrackPregenerationStatusProps) {
  const summary = buildTrackPregenerationSummary({ playlistClips, runs });
  const latestRun = summary.latestRun;

  if (!latestRun) {
    return null;
  }

  const statusLabel = messages.operations.status[latestRun.status];

  return (
    <section className="remote-track-pregeneration" aria-live="polite">
      <div className="remote-track-pregeneration-header">
        <span>{messages.operations.trackPregenerationStart}</span>
        <strong>{statusLabel}</strong>
      </div>
      {summary.trackLabels.length ? (
        <p>{summary.trackLabels.join(" · ")}</p>
      ) : null}
      <dl className="remote-track-pregeneration-metrics">
        <div>
          <dt>{messages.operations.targetCount}</dt>
          <dd>
            {summary.readyTaskCount}/{summary.taskCount}
          </dd>
        </div>
        <div>
          <dt>{messages.remote.readyAssets}</dt>
          <dd>{summary.preparedAssetIds.length}</dd>
        </div>
        <div>
          <dt>{messages.remote.playlistClips}</dt>
          <dd>{summary.queuedAssetIds.length}</dd>
        </div>
      </dl>
      {latestRun.error ? <em>{latestRun.error}</em> : null}
    </section>
  );
}
