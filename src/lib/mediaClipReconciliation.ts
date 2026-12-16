import type { MediaClip } from "./player";

const scalarKeys = [
  "assetDurationSeconds",
  "assetId",
  "bpm",
  "contextText",
  "createdAt",
  "durationSeconds",
  "folderId",
  "folderName",
  "id",
  "posterSrc",
  "providerId",
  "qualityScore",
  "segmentAnchor",
  "segmentEndSeconds",
  "segmentId",
  "segmentMotion",
  "segmentScore",
  "segmentStartSeconds",
  "source",
  "src",
  "thumbnailSrc",
  "title",
  "updatedAt",
] as const satisfies ReadonlyArray<keyof MediaClip>;

export function reconcileMediaClips(
  current: MediaClip[],
  next: MediaClip[],
): MediaClip[] {
  const currentById = new Map(current.map((clip) => [clip.id, clip]));
  let changed = current.length !== next.length;
  const reconciled = next.map((clip, index) => {
    const existing = currentById.get(clip.id);

    if (existing && sameMediaClip(existing, clip)) {
      changed ||= current[index] !== existing;
      return existing;
    }

    changed = true;
    return clip;
  });

  return changed ? reconciled : current;
}

function sameMediaClip(left: MediaClip, right: MediaClip): boolean {
  return (
    scalarKeys.every((key) => left[key] === right[key]) &&
    sameOptionalArray(left.tags, right.tags) &&
    sameOptionalArray(left.trackIds, right.trackIds) &&
    sameOptionalArray(left.trackLabels, right.trackLabels)
  );
}

function sameOptionalArray(
  left: string[] | undefined,
  right: string[] | undefined,
): boolean {
  if (left === right) {
    return true;
  }

  if (!left || !right || left.length !== right.length) {
    return false;
  }

  return left.every((value, index) => value === right[index]);
}
