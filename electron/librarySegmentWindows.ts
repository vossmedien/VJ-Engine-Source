import { segmentRankScore } from "./segmentClipMetadata";

export type LibraryPlaybackSegment = {
  id: string;
  asset_id: string;
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
  score: number;
  metadata_json: string | null;
};

export type LibraryPlaybackSegmentInput = {
  assetId: string;
  durationSeconds: number;
  fallbackSegmentCount: number;
  qualityScore: number;
  score: number;
  segments: LibraryPlaybackSegment[];
};

const fallbackLongAssetThresholdSeconds = 90;
const playbackWindowSeconds = 45;
const duplicateStartToleranceSeconds = 20;
const minimumScore = 0.5;

export function selectLibraryPlaybackSegments(
  input: LibraryPlaybackSegmentInput,
): LibraryPlaybackSegment[] {
  const requestedCount = clampInteger(input.fallbackSegmentCount, 0, 12);
  const durationSeconds = clampNumber(input.durationSeconds, 0, 3600);

  if (requestedCount <= 0 || durationSeconds <= 0) {
    return [];
  }

  const windowSeconds = Math.min(playbackWindowSeconds, durationSeconds);
  const windows: LibraryPlaybackSegment[] = [];
  const sourceSegments = [...input.segments]
    .filter((segment) => segmentIsUsable(segment, input.assetId))
    .sort((left, right) => {
      const scoreDelta = segmentRankScore(right) - segmentRankScore(left);

      return scoreDelta || left.start_seconds - right.start_seconds;
    });

  for (const segment of sourceSegments) {
    pushPlaybackWindow(windows, {
      assetId: input.assetId,
      anchorMode: "start",
      durationSeconds,
      id: `window_${safeSegmentId(segment.id)}`,
      score: segment.score,
      sourceEndSeconds: segment.end_seconds,
      sourceStartSeconds: segment.start_seconds,
      metadataJson: segment.metadata_json ?? null,
      windowSeconds,
    });

    if (windows.length >= requestedCount) {
      return windows;
    }
  }

  if (durationSeconds <= fallbackLongAssetThresholdSeconds && !windows.length) {
    return [];
  }

  const fallbackCount = fallbackWindowCount(durationSeconds, requestedCount);

  for (let index = 0; index < fallbackCount; index += 1) {
    const fraction =
      fallbackCount === 1 ? 0.12 : (index + 1) / (fallbackCount + 1);
    const maxStartSeconds = Math.max(0, durationSeconds - windowSeconds);
    const startSeconds = maxStartSeconds * fraction;

    pushPlaybackWindow(windows, {
      assetId: input.assetId,
      durationSeconds,
      id: `auto_window_${index + 1}`,
      score: Math.max(input.qualityScore || input.score || 0, minimumScore),
      sourceEndSeconds: startSeconds + windowSeconds,
      sourceStartSeconds: startSeconds,
      metadataJson: JSON.stringify({ fallback: true }),
      windowSeconds,
    });

    if (windows.length >= requestedCount) {
      return windows;
    }
  }

  return windows;
}

function pushPlaybackWindow(
  windows: LibraryPlaybackSegment[],
  options: {
    anchorMode?: "center" | "start";
    assetId: string;
    durationSeconds: number;
    id: string;
    score: number;
    sourceEndSeconds: number;
    sourceStartSeconds: number;
    metadataJson?: string | null;
    windowSeconds: number;
  },
): void {
  const midpoint = (options.sourceStartSeconds + options.sourceEndSeconds) / 2;
  const maxStartSeconds = Math.max(
    0,
    options.durationSeconds - options.windowSeconds,
  );
  const startSeconds = roundSeconds(
    clampNumber(
      options.anchorMode === "start"
        ? options.sourceStartSeconds
        : midpoint - options.windowSeconds / 2,
      0,
      maxStartSeconds,
    ),
  );

  if (
    windows.some(
      (window) =>
        Math.abs(window.start_seconds - startSeconds) <
        duplicateStartToleranceSeconds,
    )
  ) {
    return;
  }

  const endSeconds = roundSeconds(startSeconds + options.windowSeconds);

  windows.push({
    id: options.id,
    asset_id: options.assetId,
    duration_seconds: roundSeconds(endSeconds - startSeconds),
    end_seconds: endSeconds,
    metadata_json: options.metadataJson ?? null,
    score: Math.max(options.score || 0, minimumScore),
    start_seconds: startSeconds,
  });
}

function fallbackWindowCount(
  durationSeconds: number,
  requestedCount: number,
): number {
  const estimatedWindows = Math.ceil(durationSeconds / playbackWindowSeconds);

  return Math.max(1, Math.min(requestedCount, estimatedWindows));
}

function segmentIsUsable(
  segment: LibraryPlaybackSegment,
  expectedAssetId: string,
): boolean {
  const startSeconds = Number(segment.start_seconds);
  const endSeconds = Number(segment.end_seconds);

  return (
    segment.asset_id === expectedAssetId &&
    Number.isFinite(startSeconds) &&
    Number.isFinite(endSeconds) &&
    endSeconds > startSeconds
  );
}

function safeSegmentId(value: string): string {
  const safeValue = value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);

  return safeValue || "segment";
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.round(clampNumber(value, min, max));
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, value));
}

function roundSeconds(value: number): number {
  return Math.round(value * 100) / 100;
}
