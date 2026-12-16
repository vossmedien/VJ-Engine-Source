import type { Messages } from "../i18n";
import { autopilotPresetIdsForTheme } from "../lib/eventPresetSelection";

export type TrackProviderPayload =
  { ok: true; status: TrackProvidersStatus } | { ok: false; error: string };

export type SetlistPayload =
  | { ok: true; result: { ok: boolean; error?: string } }
  | { ok: false; error: string };

export type PregenerationPayload =
  | { ok: true; run: { id?: string; status?: string } | null }
  | { ok: false; error: string };

export type RemoteCommandPayload = { ok: true } | { ok: false; error: string };

export type SchedulerContextPayload = {
  id: string;
  trackId?: string;
  providerId?: TrackTimelineItem["providerId"];
  source?: TrackTimelineItem["source"];
  position?: number;
  title: string;
  artist?: string;
  bpm?: number;
  genre?: string;
  durationMs?: number;
  progressMs?: number;
  isPlaying?: boolean;
  contextSummary?: string;
  lyricsSummary?: string;
  contextSource?:
    "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
  searchTerm?: string;
};

export type ShazamRecognitionPayload =
  | {
      ok: true;
      result:
        { ok: true; track: TrackTimelineItem } | { ok: false; error: string };
    }
  | { ok: false; error: string };

export async function fetchTrackJson<TPayload>(
  path: string,
  init?: RequestInit,
): Promise<TPayload> {
  const response = await fetch(path, {
    cache: "no-store",
    ...init,
  });

  return (await response.json()) as TPayload;
}

export async function postSchedulerTrackContext(
  token: string,
  context: SchedulerContextPayload,
): Promise<RemoteCommandPayload> {
  return fetchTrackJson<RemoteCommandPayload>(
    `/api/remote/command?token=${encodeURIComponent(token)}`,
    {
      body: JSON.stringify({
        command: "set-track-context",
        context,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
}

export function schedulerContextFromRecognizedTrack(
  track: TrackTimelineItem,
): SchedulerContextPayload {
  const artist = track.artists.join(", ");
  const searchTerm = [
    track.title,
    artist,
    track.genre,
    "music mood live action footage",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    artist,
    bpm: track.bpm,
    genre: track.genre,
    contextSummary: track.lyricsSummary,
    lyricsSummary: track.lyricsSummary,
    contextSource: track.contextSource,
    id: track.id,
    providerId: track.providerId,
    searchTerm,
    source: track.source,
    title: track.title,
    trackId: track.id,
  };
}

export function trackContextPresetIds(
  context: TrackProvidersStatus["songContexts"][number] | null,
): EventModePresetId[] {
  if (!context) {
    return ["open"];
  }

  return autopilotPresetIdsForTheme(
    context.genre ?? "",
    [
      context.title,
      context.contextSummary,
      context.lyricsSummary,
      context.searchTerm,
    ].filter((value): value is string => Boolean(value)),
    {
      enabled: true,
      genre: context.genre,
      source: context.contextSource === "lyrics-summary" ? "lyrics" : "track",
      summary: context.contextSummary || context.lyricsSummary,
      title: context.title,
      artist: context.artist,
    },
  );
}

export function trackLabel(track: TrackTimelineItem): string {
  const artist = track.artists.join(", ");

  return artist ? `${track.title} - ${artist}` : track.title;
}

export function setlistTrackPreview(
  manualSetlist: TrackProvidersStatus["manualSetlist"] | undefined,
): Array<{ index: number; track: TrackTimelineItem }> {
  if (!manualSetlist?.tracks.length) {
    return [];
  }

  const start =
    typeof manualSetlist.activeIndex === "number"
      ? manualSetlist.activeIndex
      : 0;

  return manualSetlist.tracks
    .map((track, index) => ({ index, track }))
    .slice(start, start + 5);
}

export function trackMetaLabel(
  track: TrackTimelineItem,
  messages: Messages,
): string {
  const parts = [
    track.genre,
    typeof track.bpm === "number"
      ? `${messages.beatClock.bpm} ${track.bpm.toFixed(1)}`
      : "",
    bpmSourceLabel(track.bpmSource, messages),
  ].filter(Boolean);

  return parts.join(" · ");
}

export function shazamKitStatusLabel(
  status: TrackProvidersStatus["shazamkit"] | undefined,
  messages: Messages,
): string {
  if (!status?.available) {
    return messages.operations.shazamKitUnsupported;
  }

  if (!status.helperInstalled) {
    return messages.operations.shazamKitHelperMissing;
  }

  if (status.appServiceStatus === "not-configured") {
    return messages.operations.shazamKitNeedsAppService;
  }

  if (status.appServiceStatus !== "configured") {
    return messages.operations.shazamKitAppServiceUnknown;
  }

  return messages.operations.shazamKitReady;
}

function bpmSourceLabel(
  source: TrackTimelineItem["bpmSource"] | undefined,
  messages: Messages,
): string {
  if (source === "beatclock-live") {
    return "BeatClock";
  }

  if (source === "beatclock-session-estimate") {
    return messages.operations.bpmSourceLiveEstimate;
  }

  return "";
}
