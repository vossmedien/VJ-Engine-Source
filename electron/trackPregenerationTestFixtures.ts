import type { EventModeRunStatus } from "./aiVideoJobs";
import type { CuratorRunStatus } from "./curatorJobs";
import type { TrackSourcesStatus } from "./trackSourceContracts";
import { liveSourceFixture } from "./trackProviderTestFixtures";

export function trackProviderStatus(
  overrides: Partial<ReturnType<typeof songContext>> = {},
): TrackSourcesStatus {
  return {
    manualSetlist: {
      activeIndex: null,
      activeTrack: null,
      configured: true,
      count: 0,
      id: "manual-setlist",
      sourceLabel: "",
      tracks: [],
    },
    shazamkit: {
      appServiceConfigured: false,
      appServiceStatusSource: "unknown",
      appServiceStatus: "unknown",
      available: true,
      canAttemptRecognition: true,
      bundleId: "de.vossmedien.vjengine",
      configured: false,
      helperInstalled: true,
      id: "shazamkit",
      mode: "native-helper",
      note: "",
      requiredAppService: "ShazamKit",
    },
    songContexts: [
      { ...songContext("one", "Track One"), ...overrides },
      songContext("two", "Track Two"),
    ],
    curatorLive: liveSourceFixture({ connected: true, enabled: true }),
  };
}

export function curatorRun(id: string): CuratorRunStatus {
  return {
    id,
    status: "running",
    style: "techno",
    providers: ["youtube"],
    createdAt: "2026-07-05T11:00:00.000Z",
  };
}

export function eventRun(id: string): EventModeRunStatus {
  return {
    id,
    status: "running",
    presetIds: ["club"],
    prompts: [],
    jobIds: [],
    trackContext: {},
    seconds: 8,
    mock: true,
    estimatedCostUsd: 0,
    createdAt: "2026-07-05T11:00:00.000Z",
  };
}

function songContext(id: string, title: string) {
  const lyricsSummary =
    id === "one" ? "lyrics describe an underground release" : "";
  return {
    artist: "DJ Test",
    bpm: 132,
    contextSource:
      id === "one" ? ("lyrics-summary" as const) : ("metadata" as const),
    contextSummary: lyricsSummary || "dark techno metadata, club crowd cues",
    genre: "Dark Techno",
    id: `context-${id}`,
    lyricsSummary,
    position: id === "one" ? 0 : 1,
    providerId: "playlist-curator" as const,
    searchTerm: `${title} DJ Test club crowd dance live footage`,
    source: id === "one" ? ("current" as const) : ("queue" as const),
    summary: `Track: ${title}. Artist: DJ Test.`,
    title,
    trackId: id,
  };
}
