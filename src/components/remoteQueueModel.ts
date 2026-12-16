import { formatMessage, type Messages } from "../i18n";
import { clipMatchesSearch } from "../lib/clipSearch";
import type { MediaClip } from "../lib/player";
import { clipHasRemoteReviewFlag } from "./remoteQueueLogic";
import { remoteVisibleClips } from "./remoteVisibleClips";
import {
  liveSlotDurationLabel,
  originalDurationSuffix,
} from "./clipDurationLabels";
import { providerDisplayLabel } from "./providerDisplayLabel";
import type {
  RemoteLibraryFilter,
  RemoteQueueMode,
} from "./remoteQueuePreferences";

export function buildRemoteLibrary(
  clips: MediaClip[],
  filterId: RemoteLibraryFilter,
  searchQuery: string,
): MediaClip[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return remoteVisibleClips(clips)
    .filter((clip) => clipMatchesFilter(clip, filterId))
    .filter((clip) => clipMatchesSearch(clip, normalizedQuery))
    .sort((left, right) => dateMs(right.createdAt) - dateMs(left.createdAt));
}

export function upBeforeClipId(
  clips: MediaClip[],
  index: number,
): string | null {
  return clips[index - 1]?.id ?? null;
}

export function downBeforeClipId(
  clips: MediaClip[],
  index: number,
): string | null {
  return clips[index + 2]?.id ?? null;
}

export function clipMatchesFilter(
  clip: MediaClip,
  filterId: RemoteLibraryFilter,
): boolean {
  if (filterId === "ready") {
    return !clipHasRemoteReviewFlag(clip);
  }

  if (filterId === "all") {
    return true;
  }

  if (filterId === "youtube") {
    return clip.providerId === "youtube";
  }

  if (filterId === "ai") {
    return clip.providerId === "ai-google";
  }

  if (filterId === "stock") {
    return ["pexels", "pixabay"].includes(clip.providerId ?? "");
  }

  if (filterId === "uploads") {
    const sourceId = clip.providerId ?? clip.source;
    return ["uploads", "upload", "local-folder", "local"].includes(sourceId);
  }

  return clipHasRemoteReviewFlag(clip);
}

export function clipMetaLabel(clip: MediaClip, messages: Messages): string {
  return `${remoteClipSourceLabel(clip, messages)} · ${liveSlotDurationLabel(
    clip,
    messages,
  )}${originalDurationSuffix(clip, messages)}`;
}

export function remoteClipSourceLabel(
  clip: MediaClip,
  messages: Messages,
): string {
  if (clip.providerId) {
    return providerDisplayLabel(clip.providerId, messages);
  }

  if (clip.source === "local-demo") {
    return messages.queue.source.demo;
  }

  return messages.queue.source.library;
}

export function dateMs(value: string | undefined): number {
  const timestamp = value ? Date.parse(value) : 0;

  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function mediaModeDetail({
  filterId,
  libraryCount,
  messages,
  mode,
  nextClip,
  playlistCount,
  searchQuery,
}: {
  filterId: RemoteLibraryFilter;
  libraryCount: number;
  messages: Messages;
  mode: RemoteQueueMode;
  nextClip: MediaClip | null;
  playlistCount: number;
  searchQuery: string;
}): string {
  if (mode === "playlist") {
    return formatMessage(messages.remote.mediaModeDetails.playlist, {
      count: playlistCount,
      next: nextClip?.title ?? messages.queue.empty,
    });
  }

  const detail = formatMessage(messages.remote.mediaModeDetails.library, {
    count: libraryCount,
    filter: messages.library.folders[filterId],
  });
  const query = searchQuery.trim();

  return query
    ? `${detail} · ${formatMessage(messages.remote.mediaModeSearchSuffix, {
        query,
      })}`
    : detail;
}

export function libraryFilterSummaryLabel(
  count: number,
  filterId: RemoteLibraryFilter,
  messages: Messages,
): string {
  const template =
    count === 1
      ? messages.library.filterSummarySingular
      : messages.library.filterSummary;

  return formatMessage(template, {
    count,
    filter: messages.library.folders[filterId],
  });
}
