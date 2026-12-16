import type {
  EventSetList,
  EventSetPreparationStatus,
  EventSetPreparationUpdate,
  EventSetSummary,
  EventSetVersion,
  SpotifyLiveStatus,
} from "./eventSetContracts";
import type {
  EventSetLiveTrackResolver,
  EventSetMode,
  EventSetPreparationConfig,
  EventSetPreparationJob,
  EventSetRuntimeTrack,
  LocalEventSetState,
  LocalEventSetSummary,
} from "./eventSetDomain";

export interface CuratorConnectionStatus {
  connected: boolean;
  baseUrl: string;
  deviceId: string;
  deviceName: string;
  scopes: string[];
  spotifyLiveEnabled: boolean;
  error?: string;
}

export interface EventSetCuratorApi {
  status(): CuratorConnectionStatus;
  connectionUrl(locale?: "de" | "en"): string;
  completeConnection(callbackUrl: string): Promise<CuratorConnectionStatus>;
  disconnect(): Promise<void>;
  listEventSets(): Promise<EventSetList>;
  getEventSet(input: {
    eventSetId: string;
    versionId: string;
    etag?: string;
  }): Promise<{
    version: EventSetVersion | null;
    etag: string | null;
    notModified: boolean;
  }>;
  spotifyLive(): Promise<SpotifyLiveStatus>;
  spotifyCommand(
    command:
      | {
          action: "start-set";
          eventSetId: string;
          versionId: string;
          deviceId?: string;
        }
      | {
          action: "pause" | "resume" | "next" | "previous";
          deviceId?: string;
        },
  ): Promise<void>;
  updatePreparation(
    eventSetId: string,
    update: EventSetPreparationUpdate,
  ): Promise<void>;
  updateTrackPreparations(input: {
    eventSetId: string;
    versionId: string;
    deviceId: string;
    revision: number;
    tracks: Array<{
      trackId: string;
      linkedVisualCount: number;
      targetVisualCount: number;
      status: EventSetPreparationStatus;
      sourceKinds: string[];
      errorCode?: string | null;
    }>;
  }): Promise<void>;
}

export interface EventSetLocalStore extends EventSetLiveTrackResolver {
  save(
    summary: EventSetSummary,
    version: EventSetVersion,
    etag?: string | null,
  ): void;
  list(): LocalEventSetSummary[];
  eventSetIdsMissingFrom(publishedIds: string[]): string[];
  removeEventSets(eventSetIds: string[]): void;
  loadVersion(versionId: string): EventSetVersion | null;
  versionEtag(versionId: string): string | null;
  state(): LocalEventSetState;
  activate(input: {
    eventSetId: string;
    versionId: string;
    mode?: EventSetMode;
  }): LocalEventSetState;
  setMode(mode: EventSetMode): LocalEventSetState;
  setManualPosition(position: number): LocalEventSetState;
}

export interface EventSetPreparationQueuePort {
  start(input: {
    eventSetId: string;
    versionId: string;
    config?: Partial<EventSetPreparationConfig>;
  }): EventSetPreparationJob;
  list(): EventSetPreparationJob[];
  cancel(jobId: string): EventSetPreparationJob | null;
  discardEventSets(eventSetIds: string[]): void;
  resume(jobId: string): EventSetPreparationJob;
  dispose?: () => void;
}

export interface EventSetRuntimePreparation {
  id: string;
  eventSetId: string;
  versionId: string;
  status: EventSetPreparationStatus;
  revision: number;
  readyTracks: number;
  totalTracks: number;
  poolReady: number;
  offlineReady: boolean;
  errorCode: string | null;
  config: Pick<
    EventSetPreparationConfig,
    "targetPerTrack" | "poolTarget" | "includeAi" | "aiBudgetUsd"
  >;
}

export interface EventSetRuntimeStatus {
  connection: CuratorConnectionStatus;
  sets: LocalEventSetSummary[];
  state: LocalEventSetState;
  current: EventSetRuntimeTrack | null;
  next: EventSetRuntimeTrack | null;
  preparation: EventSetRuntimePreparation | null;
  staleVersion: boolean;
  liveUpdatedAt: string | null;
  remainingTrackMs: number | null;
  error: string | null;
  updatedAt: string;
}

export interface EventSetVisualAssetResolver {
  forTrack(canonicalTrackId: string, limit?: number): string[];
  forPool(versionId: string, limit?: number): string[];
}
