import type { MediaClip } from "./playerState";
import { libraryClipContextMetadata } from "./libraryContextMetadata";
import {
  mergedLibraryTrackIds,
  mergedLibraryTrackLabels,
  parseLibraryTrackLinks,
} from "./libraryTrackLinks";

type TrackMetadataRow = {
  metadata_json: string | null;
  track_contexts: string | null;
  track_ids: string | null;
  track_links_json: string | null;
  track_link_revision: number | null;
  track_links_authoritative: number | null;
};

export function libraryClipTrackMetadata(
  row: TrackMetadataRow,
): Pick<
  MediaClip,
  | "bpm"
  | "contextText"
  | "trackIds"
  | "trackLabels"
  | "trackLinks"
  | "trackLinkRevision"
> {
  const contextMetadata = libraryClipContextMetadata(row.metadata_json);
  const trackIds = mergedLibraryTrackIds(row.track_ids);
  const trackLabels = mergedLibraryTrackLabels(row.track_contexts);
  const trackLinks = parseLibraryTrackLinks(row.track_links_json);

  return {
    ...(contextMetadata.bpm ? { bpm: contextMetadata.bpm } : {}),
    ...(contextMetadata.contextText
      ? { contextText: contextMetadata.contextText }
      : {}),
    ...(trackIds ? { trackIds } : {}),
    ...(trackLabels ? { trackLabels } : {}),
    ...(trackLinks ? { trackLinks } : {}),
    trackLinkRevision: Math.max(0, Number(row.track_link_revision ?? 0)),
  };
}
