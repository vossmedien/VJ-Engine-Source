import type {
  EventSetPreparationStatus,
  SpotifyLiveStatus,
} from "./eventSetContracts";

export type EventSetMode = "manual" | "spotify-live";

export interface LocalEventSetSummary {
  id: string;
  title: string;
  activeVersionId: string | null;
  latestVersionId: string;
  latestVersionNumber: number;
  trackCount: number;
  contentHash: string;
  syncedAt: string;
}

export interface LocalEventSetState {
  activeEventSetId: string | null;
  activeVersionId: string | null;
  manualPosition: number;
  mode: EventSetMode;
}

export type PreparationTaskStatus =
  "queued" | "running" | "ready" | "partial" | "error" | "cancelled";

export interface EventSetPreparationConfig {
  targetPerTrack: number;
  poolTarget: number;
  includeDiscovery: boolean;
  includeAi: boolean;
  aiBudgetUsd: number;
  aiCostConfirmed: boolean;
  discoveryProviders: string[];
  discoveryMinQualityScore: number;
}

export interface EventSetPreparationTask {
  id: string;
  eventSetTrackId: string;
  canonicalTrackId: string;
  position: number;
  title: string;
  artist: string;
  metadataProvenance: string[];
  vjBrief: string;
  status: PreparationTaskStatus;
  linkedVisualCount: number;
  targetVisualCount: number;
  sourceKinds: string[];
  errorCode: string | null;
  attempts: number;
  discoveryRunId: string | null;
  aiRunId: string | null;
}

export interface EventSetPreparationJob {
  id: string;
  eventSetId: string;
  versionId: string;
  status: EventSetPreparationStatus;
  revision: number;
  config: EventSetPreparationConfig;
  errorCode: string | null;
  cancelRequested: boolean;
  readyTracks: number;
  totalTracks: number;
  poolReady: number;
  poolAttempts: number;
  poolRunId: string | null;
  poolErrorCode: string | null;
  offlineReady: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  tasks: EventSetPreparationTask[];
}

export interface EventSetRuntimeTrack {
  canonicalTrackId: string | null;
  eventSetTrackId: string | null;
  position: number | null;
  title: string;
  artist: string;
  matchQuality: "exact" | "manual" | "fallback";
  source: "event-set" | "spotify-live" | "shared-pool";
}

export interface EventSetLiveTrackResolver {
  resolveLiveTrack(track: SpotifyLiveStatus["current"]): string | null;
}
