import type { MediaClip } from "./player";

export function selectWarmupClips(
  playlist: MediaClip[],
  selectedClipId: string | null,
  activeLayerClipIds: Array<string | null>,
  lowResource: boolean,
): MediaClip[] {
  const targetCount = lowResource ? 1 : 2;
  const activeClipIds = new Set(activeLayerClipIds.filter(Boolean));
  const playable = playlist.filter(
    (clip) => clip.source !== "diagnostic" && !activeClipIds.has(clip.id),
  );

  if (playable.length === 0) {
    return [];
  }

  const selectedIndex = Math.max(
    0,
    playable.findIndex((clip) => clip.id === selectedClipId),
  );
  const clips: MediaClip[] = [];

  for (let offset = 1; offset <= playable.length; offset += 1) {
    const clip = playable[(selectedIndex + offset) % playable.length];

    if (clip && !clips.some((candidate) => candidate.id === clip.id)) {
      clips.push(clip);
    }

    if (clips.length >= targetCount) {
      break;
    }
  }

  return clips;
}
