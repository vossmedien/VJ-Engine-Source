import type { Messages } from "../i18n";
import type { AutopilotSetProgress as AutopilotProgress } from "../lib/autopilotSetProgress";

type AutopilotSetProgressProps = {
  messages: Messages;
  progress: AutopilotProgress;
};

export function AutopilotSetProgress({
  messages,
  progress,
}: AutopilotSetProgressProps) {
  const hasDurationTarget = progress.targetDurationSeconds > 0;
  const hasMissingCoverage =
    progress.missingCount > 0 || progress.missingDurationSeconds > 0;
  const detail =
    progress.targetCount <= 0
      ? messages.operations.autopilotSetProgressIdle
      : hasMissingCoverage
        ? formatProgressText(
            messages.operations.autopilotSetProgressMissingDetail,
            {
              missing: progress.missingCount,
              missingMinutes: formatMinutes(progress.missingDurationSeconds),
              waiting: progress.waitingCount,
            },
          )
        : formatProgressText(messages.operations.autopilotSetProgressDetail, {
            library: progress.libraryReadyCount,
            libraryMinutes: formatMinutes(progress.libraryDurationSeconds),
            playlist: progress.playlistQueuedCount,
            playlistMinutes: formatMinutes(progress.playlistDurationSeconds),
            target: progress.targetCount,
            targetMinutes: formatMinutes(progress.targetDurationSeconds),
          });

  return (
    <section className="autopilot-set-progress">
      <div className="autopilot-set-progress-heading">
        <strong>{messages.operations.autopilotSetProgressTitle}</strong>
        <span>{detail}</span>
      </div>
      <div className="autopilot-set-progress-grid">
        <AutopilotProgressMetric
          label={messages.operations.autopilotSetProgressLibrary}
          progress={progress.libraryProgress}
          value={progressMetricValue({
            count: progress.libraryReadyCount,
            durationSeconds: progress.libraryDurationSeconds,
            hasDurationTarget,
            target: progress.targetCount,
            targetDurationSeconds: progress.targetDurationSeconds,
          })}
        />
        <AutopilotProgressMetric
          label={messages.operations.autopilotSetProgressPlaylist}
          progress={progress.playlistProgress}
          value={progressMetricValue({
            count: progress.playlistQueuedCount,
            durationSeconds: progress.playlistDurationSeconds,
            hasDurationTarget,
            target: progress.targetCount,
            targetDurationSeconds: progress.targetDurationSeconds,
          })}
        />
        <AutopilotProgressMetric
          label={messages.operations.autopilotSetProgressWaiting}
          progress={progress.waitingCount > 0 ? 1 : 0}
          value={String(progress.waitingCount)}
        />
        <AutopilotProgressMetric
          label={messages.operations.autopilotSetProgressMissing}
          progress={hasMissingCoverage ? 1 : 0}
          value={
            hasDurationTarget
              ? `${formatMinutes(progress.missingDurationSeconds)}m`
              : String(progress.missingCount)
          }
        />
      </div>
    </section>
  );
}

function progressMetricValue({
  count,
  durationSeconds,
  hasDurationTarget,
  target,
  targetDurationSeconds,
}: {
  count: number;
  durationSeconds: number;
  hasDurationTarget: boolean;
  target: number;
  targetDurationSeconds: number;
}): string {
  if (hasDurationTarget) {
    return `${formatMinutes(durationSeconds)}m/${formatMinutes(
      targetDurationSeconds,
    )}m`;
  }

  return target > 0 ? `${count}/${target}` : String(count);
}

function AutopilotProgressMetric({
  label,
  progress,
  value,
}: {
  label: string;
  progress: number;
  value: string;
}) {
  return (
    <span>
      <em>{label}</em>
      <strong>{value}</strong>
      <i style={{ transform: `scaleX(${progress})` }} />
    </span>
  );
}

function formatProgressText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function formatMinutes(seconds: number): string {
  const minutes = Math.max(0, seconds / 60);
  const rounded = Math.round(minutes * 10) / 10;

  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
