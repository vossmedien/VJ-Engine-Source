import type { MediaClip } from "../lib/player";

export type TrackPregenerationSummary = {
  latestRun: TrackPregenerationRunStatus | null;
  preparedAssetIds: string[];
  queuedAssetIds: string[];
  readyTaskCount: number;
  taskCount: number;
  trackLabels: string[];
};

export function buildTrackPregenerationSummary({
  playlistClips,
  runs,
}: {
  playlistClips: MediaClip[];
  runs: TrackPregenerationRunStatus[];
}): TrackPregenerationSummary {
  const latestRun = latestTrackPregenerationRun(runs);

  if (!latestRun) {
    return {
      latestRun: null,
      preparedAssetIds: [],
      queuedAssetIds: [],
      readyTaskCount: 0,
      taskCount: 0,
      trackLabels: [],
    };
  }

  const preparedAssetIds = uniqueStrings(
    latestRun.tasks.flatMap((task) => [
      ...(task.curatorAssetIds ?? []),
      ...(task.eventAssetIds ?? []),
    ]),
  );
  const playlistAssetIds = new Set(
    playlistClips.flatMap((clip) => [clip.assetId, clip.id]).filter(Boolean),
  );
  const queuedAssetIds = preparedAssetIds.filter((assetId) =>
    playlistAssetIds.has(assetId),
  );

  return {
    latestRun,
    preparedAssetIds,
    queuedAssetIds,
    readyTaskCount: latestRun.tasks.filter(taskHasReadyOutput).length,
    taskCount: latestRun.tasks.length,
    trackLabels: uniqueStrings(
      latestRun.tasks.map((task) => trackSummaryLabel(task.trackContext)),
    )
      .filter(Boolean)
      .slice(0, 3),
  };
}

function latestTrackPregenerationRun(
  runs: TrackPregenerationRunStatus[],
): TrackPregenerationRunStatus | null {
  return (
    [...runs].sort(
      (left, right) => timestamp(right.createdAt) - timestamp(left.createdAt),
    )[0] ?? null
  );
}

function taskHasReadyOutput(task: TrackPregenerationTaskStatus): boolean {
  return (
    task.curatorStatus === "completed" ||
    task.eventStatus === "completed" ||
    Boolean(task.curatorAssetIds?.length) ||
    Boolean(task.eventAssetIds?.length)
  );
}

function trackSummaryLabel(
  track: TrackProvidersStatus["songContexts"][number],
): string {
  const title = track.title.trim();
  const artist = track.artist?.trim();

  if (!title) {
    return "";
  }

  return artist ? `${title} - ${artist}` : title;
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [
    ...new Set(values.filter((value): value is string => Boolean(value))),
  ];
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
