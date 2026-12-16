/// <reference types="vite/client" />

type RuntimePaths = {
  root: string;
  cache: string;
  logs: string;
  temp: string;
};

type DisplayInfo = {
  id: number;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
  primary: boolean;
};

type LayerKey = "A" | "B";

type BridgePlayerCommand = {
  type: string;
  [key: string]: unknown;
};

type BridgeRemoteAction = {
  type: string;
  [key: string]: unknown;
};

type RemoteStatus = {
  clientBuildId: string;
  enabled: boolean;
  host: string;
  port: number;
  localUrl: string;
  lanUrl: string;
  token?: string;
  tokenRequired: boolean;
  transport?: {
    backpressureSkips: number;
    beatMessagesSent: number;
    bufferedAmountBytes: number;
    bytesSent: number;
    coalescedBroadcasts: number;
    controlMessagesSent: number;
    deltaMessagesSent: number;
    fullSnapshotsSent: number;
    highWaterMarkBytes: number;
    maxBufferedAmountBytes: number;
    messagesSent: number;
    protocolVersion: number;
    resyncSnapshotsSent: number;
    revision: number;
  };
  websocketClients: number;
};

type BuildProvenance = {
  buildId: string;
  builtAt: string | null;
  channel: string;
  commitSha: string;
  dirty: boolean;
  product: string;
  schemaVersion: 1;
  version: string;
};

type CapturePermissionStatus = {
  microphone: string;
  screen: string;
};

type SystemAudioFrame = {
  energy: number;
  bands: {
    low: number;
    mid: number;
    high: number;
  };
};

type SystemAudioStartResult = {
  ok: boolean;
  error?: string;
  diagnostic?: string;
};

type SystemAudioError = {
  message: string;
  diagnostic?: string;
};

type LibraryFolder = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

type LibraryAssetPatch = {
  title?: unknown;
  folderId?: unknown;
};

type ProviderOpsStatus = {
  id: string;
  name: string;
  kind: "local" | "network" | "stock" | "upload" | "ai-video" | "track";
  enabledByDefault: boolean;
  configured: boolean;
  requiresKey: boolean;
  keyEnv?: string;
  keyAliases?: string[];
};

type CuratorRunStatus = {
  id: string;
  status: "running" | "completed" | "error" | "cancelled";
  style: string;
  providers: string[];
  operationAttempt?: number;
  operationBatchTargetCount?: number;
  operationBlockReason?:
    | "ai-budget"
    | "ai-provider-unavailable"
    | "ai-spend-cap"
    | "source-exhausted";
  operationCurrentDurationSeconds?: number;
  operationMaxAttempts?: number;
  operationMaxStalledAttempts?: number;
  operationMissingDurationSeconds?: number;
  operationParentId?: string;
  operationStalledAttempts?: number;
  workerExitCode?: number | null;
  workerExitSignal?: string | null;
  workerTimeoutMs?: number;
  operationScope?:
    "set-autopilot" | "set-autopilot-continuation" | "track-pregeneration";
  operationTitle?: string;
  createdAt: string;
  completedAt?: string;
  summary?: unknown;
  error?: string;
};

type TrackPregenerationTaskStatus = {
  id: string;
  trackContext: TrackProvidersStatus["songContexts"][number];
  curatorAssetIds?: string[];
  eventAssetIds?: string[];
  curatorRunId?: string;
  curatorSummary?: unknown;
  curatorStatus?: "queued" | CuratorRunStatus["status"];
  eventJobIds?: string[];
  eventRunId?: string;
  eventStatus?: EventModeRunStatus["status"];
};

type TrackPregenerationRunStatus = {
  id: string;
  status: "running" | "completed" | "error" | "cancelled";
  createdAt: string;
  completedAt?: string;
  tasks: TrackPregenerationTaskStatus[];
  error?: string;
};

type UploadFileStatus = {
  id: string;
  name: string;
  status: "uploading" | "processing" | "ready" | "error" | "cancelled";
  sizeBytes: number;
  createdAt: string;
  assetId?: string;
  error?: string;
  playNext: boolean;
  linkedTrackLabels?: string[];
};

type LibraryTrackChoice = {
  canonicalTrackId: string;
  title: string;
  artist: string;
  label: string;
  trackIds: string[];
  origins: Array<
    | "current"
    | "event-set"
    | "manual-setlist"
    | "playlist-curator"
    | "dj-source"
    | "spotify"
    | "shazamkit"
    | "catalog"
  >;
  isCurrent: boolean;
};

type LibraryTrackLinkState = {
  assetId: string;
  revision: number;
  links: import("./lib/libraryTrackLinkTypes").LibraryTrackLink[];
};

type LibraryTrackLinkUpdateResponse =
  | {
      ok: true;
      result: LibraryTrackLinkState & { changed: boolean };
    }
  | {
      ok: false;
      error: "track_link_revision_conflict";
      status: 409;
      current: LibraryTrackLinkState;
    };

type UploadSessionStatus = {
  id: string;
  uploadToken?: string;
  uploadPageUrl?: string;
  expiresAt: string;
  files: UploadFileStatus[];
  trackChoices?: LibraryTrackChoice[];
};

type AiVideoJobSource = "manual" | "event-mode";

type AiReferenceImageStatus = {
  id: string;
  name: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
  src: string;
  createdAt: string;
};

type AiVideoTrackContext = {
  trackId?: string;
  providerId?: "playlist-curator" | "spotify" | "manual-setlist" | "shazamkit";
  source?: "current" | "queue" | "setlist" | "recognized";
  position?: number;
  title?: string;
  artist?: string;
  genre?: string;
  bpm?: number;
  durationMs?: number;
  progressMs?: number;
  isPlaying?: boolean;
  contextSummary?: string;
  lyricsSummary?: string;
  contextSource?:
    "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
};

type EventModePresetId =
  | "open"
  | "party"
  | "techno"
  | "crowd"
  | "laser"
  | "dancer"
  | "retro"
  | "club"
  | "rap"
  | "yoga"
  | "ambient"
  | "nature"
  | "dinner";

type EventModePromptPlan = {
  presetId: EventModePresetId;
  presetLabel: string;
  prompt: string;
  referenceImageIds?: string[];
  title: string;
};

type AiVideoJobStatus = {
  id: string;
  providerId: "ai-google";
  status: "queued" | "running" | "completed" | "error" | "cancelled";
  source: AiVideoJobSource;
  prompt: string;
  model: string;
  seconds: number;
  aspectRatio: "16:9" | "9:16";
  estimatedCostUsd: number;
  mock: boolean;
  playNext: boolean;
  eventRunId?: string;
  presetId?: EventModePresetId;
  presetLabel?: string;
  title?: string;
  trackContext?: AiVideoTrackContext;
  referenceImageIds?: string[];
  referenceImageConsentConfirmed?: boolean;
  referenceImages?: AiReferenceImageStatus[];
  createdAt: string;
  completedAt?: string;
  assetId?: string;
  error?: string;
};

type AiVideoBudgetSummary = {
  completedPaidUsd: number;
  committedOrReservedUsd: number;
  costPerSecondUsd: number;
  failedPaidUsd: number;
  maxJobCostUsd: number;
  paidJobs: number;
  providerBlocked: boolean;
  providerBlockReason: "spend-cap" | null;
  remainingSessionUsd: number;
  reservedPaidUsd: number;
  sessionBudgetUsd: number;
  totalJobs: number;
  updatedAt: string;
};

type EventModeRunStatus = {
  id: string;
  status: "queued" | "running" | "completed" | "error" | "cancelled";
  presetIds: EventModePresetId[];
  prompts: EventModePromptPlan[];
  jobIds: string[];
  assetIds?: string[];
  trackContext: AiVideoTrackContext;
  seconds: number;
  mock: boolean;
  estimatedCostUsd: number;
  createdAt: string;
  completedAt?: string;
  error?: string;
};

type EventSetPreparationJobStatus = {
  id: string;
  eventSetId: string;
  versionId: string;
  status:
    | "not_started"
    | "running"
    | "partial"
    | "ready"
    | "error"
    | "cancelled"
    | "stale";
  revision: number;
  readyTracks: number;
  totalTracks: number;
  poolReady: number;
  offlineReady: boolean;
  config: {
    targetPerTrack: number;
    poolTarget: number;
    includeAi: boolean;
    aiBudgetUsd: number;
  };
  tasks: Array<{
    id: string;
    eventSetTrackId: string;
    position: number;
    title: string;
    artist: string;
    status: "queued" | "running" | "ready" | "partial" | "error" | "cancelled";
    linkedVisualCount: number;
    targetVisualCount: number;
    sourceKinds: string[];
    errorCode: string | null;
  }>;
};

type EventSetRuntimePreparationStatus = Omit<
  EventSetPreparationJobStatus,
  "tasks"
> & { errorCode: string | null };

type EventSetRuntimeTrack = {
  canonicalTrackId: string | null;
  eventSetTrackId: string | null;
  position: number | null;
  title: string;
  artist: string;
  matchQuality: "exact" | "manual" | "fallback";
  source: "event-set" | "spotify-live" | "shared-pool";
};

type EventSetRuntimeStatus = {
  connection: {
    connected: boolean;
    baseUrl: string;
    deviceId: string;
    deviceName: string;
    scopes: string[];
    spotifyLiveEnabled: boolean;
    error?: string;
  };
  sets: Array<{
    id: string;
    title: string;
    activeVersionId: string | null;
    latestVersionId: string;
    latestVersionNumber: number;
    trackCount: number;
    contentHash: string;
    syncedAt: string;
  }>;
  state: {
    activeEventSetId: string | null;
    activeVersionId: string | null;
    manualPosition: number;
    mode: "manual" | "spotify-live";
  };
  current: EventSetRuntimeTrack | null;
  next: EventSetRuntimeTrack | null;
  preparation: EventSetRuntimePreparationStatus | null;
  staleVersion: boolean;
  liveUpdatedAt: string | null;
  remainingTrackMs: number | null;
  error: string | null;
  updatedAt: string;
};

type VjEngineApi = {
  getRuntimePaths: () => Promise<RuntimePaths>;
  getBuildProvenance: () => Promise<BuildProvenance>;
  getDisplays: () => Promise<DisplayInfo[]>;
  getPlayerState: () => Promise<unknown>;
  dispatchPlayerCommand: (command: BridgePlayerCommand) => void;
  resetPlaybackSession: () => Promise<unknown>;
  refreshLibrary: () => Promise<unknown>;
  importLocalLibraryMedia: () => Promise<{
    canceled: boolean;
    session: UploadSessionStatus | null;
  }>;
  listLibraryAssets: () => Promise<unknown>;
  listLibraryFolders: () => Promise<LibraryFolder[]>;
  createLibraryFolder: (name: string) => Promise<LibraryFolder>;
  renameLibraryFolder: (
    folderId: string,
    name: string,
  ) => Promise<LibraryFolder>;
  updateLibraryAsset: (
    assetId: string,
    patch: LibraryAssetPatch,
  ) => Promise<unknown>;
  getLibraryTrackCatalog: () => Promise<{
    generatedAt: string;
    choices: LibraryTrackChoice[];
  }>;
  getLibraryTrackLinks: (assetId: string) => Promise<LibraryTrackLinkState>;
  updateLibraryTrackLinks: (
    assetId: string,
    update: { canonicalTrackIds: string[]; revision: number },
  ) => Promise<LibraryTrackLinkUpdateResponse>;
  acceptLibraryAssetReview: (assetId: string) => Promise<unknown>;
  deleteLibraryAsset: (assetId: string) => Promise<unknown>;
  getCapturePermissionStatus: () => Promise<CapturePermissionStatus>;
  openSystemAudioSettings: () => Promise<boolean>;
  getRemoteStatus: () => Promise<RemoteStatus>;
  getProviderOpsStatus: () => Promise<ProviderOpsStatus[]>;
  getEventSetStatus: () => Promise<EventSetRuntimeStatus>;
  connectPlaylistCurator: (locale?: "de" | "en") => Promise<{ url: string }>;
  disconnectPlaylistCurator: () => Promise<EventSetRuntimeStatus>;
  syncEventSets: () => Promise<EventSetRuntimeStatus>;
  activateEventSet: (payload: {
    eventSetId: string;
    versionId: string;
    mode: "manual" | "spotify-live";
  }) => Promise<EventSetRuntimeStatus>;
  setEventSetMode: (
    mode: "manual" | "spotify-live",
  ) => Promise<EventSetRuntimeStatus>;
  stepEventSet: (delta: -1 | 1) => Promise<EventSetRuntimeStatus>;
  controlEventSetPlayback: (
    action: "start-set" | "pause" | "resume" | "next" | "previous",
  ) => Promise<EventSetRuntimeStatus>;
  prepareEventSet: (config: unknown) => Promise<EventSetPreparationJobStatus>;
  cancelEventSetPreparation: (
    jobId: string,
  ) => Promise<EventSetPreparationJobStatus | null>;
  resumeEventSetPreparation: (
    jobId: string,
  ) => Promise<EventSetPreparationJobStatus>;
  getTrackProviderStatus: () => Promise<TrackProvidersStatus>;
  prepareTrackVisualPlan: () => Promise<
    NonNullable<TrackProvidersStatus["visualPlan"]>
  >;
  setTrackSourceSelection: (payload: {
    mode: "auto" | "manual";
    sourceId?: string;
  }) => Promise<{ ok: true }>;
  importTrackPlanFile: () => Promise<TrackPlanMutationResult>;
  openTrackSourceBridgeFolder: () => Promise<{
    error?: string;
    ok: boolean;
  }>;
  clearTrackPlan: () => Promise<TrackPlanMutationResult>;
  setActiveTrackPlanTrack: (payload: {
    direction?: "previous" | "next";
    index?: number;
  }) => Promise<TrackPlanMutationResult>;
  startCuratorRun: (payload: unknown) => Promise<CuratorRunStatus>;
  cancelCuratorRun: (id: string) => Promise<CuratorRunStatus | null>;
  listCuratorRuns: () => Promise<CuratorRunStatus[]>;
  cancelTrackPregenerationRun: (
    id: string,
  ) => Promise<TrackPregenerationRunStatus | null>;
  listTrackPregenerationRuns: () => Promise<TrackPregenerationRunStatus[]>;
  createUploadSession: () => Promise<UploadSessionStatus>;
  getUploadSession: (
    id: string,
    token: string,
  ) => Promise<UploadSessionStatus | null>;
  listUploadSessions: () => Promise<UploadSessionStatus[]>;
  cancelUploadFile: (
    id: string,
    token: string,
    fileId: string,
  ) => Promise<UploadSessionStatus | null>;
  startAiVideoJob: (payload: unknown) => Promise<AiVideoJobStatus>;
  cancelAiVideoJob: (id: string) => Promise<AiVideoJobStatus | null>;
  listAiVideoJobs: () => Promise<AiVideoJobStatus[]>;
  startEventModeRun: (payload: unknown) => Promise<EventModeRunStatus>;
  cancelEventModeRun: (id: string) => Promise<EventModeRunStatus | null>;
  listEventModeRuns: () => Promise<EventModeRunStatus[]>;
  updateBeatClockState: (state: unknown) => void;
  startNativeSystemAudio: () => Promise<SystemAudioStartResult>;
  stopNativeSystemAudio: () => Promise<SystemAudioStartResult>;
  openOutputWindow: (displayId?: number) => Promise<unknown>;
  closeOutputWindow: () => Promise<unknown>;
  onPlayerState: (
    callback: (
      state: unknown,
      update?: {
        kind: "delta" | "snapshot";
        revision: number | null;
      },
    ) => void,
  ) => () => void;
  onLibraryAssets: (callback: (clips: unknown) => void) => () => void;
  onRemoteAction: (
    callback: (action: BridgeRemoteAction) => void,
  ) => () => void;
  onEventSetStatus: (
    callback: (status: EventSetRuntimeStatus) => void,
  ) => () => void;
  onClosePreviewShortcut: (callback: () => void) => () => void;
  onNativeSystemAudioFrame: (
    callback: (frame: SystemAudioFrame) => void,
  ) => () => void;
  onNativeSystemAudioError: (
    callback: (error: SystemAudioError) => void,
  ) => () => void;
  versions: {
    chrome: string;
    electron: string;
    node: string;
  };
};

interface Window {
  vjEngine?: VjEngineApi;
  webkitAudioContext?: typeof AudioContext;
  __vjPerformanceProbe?: {
    reactCommits?: {
      bySurface: Record<string, number>;
      registeredSurfaces: string[];
      total: number;
    };
  };
}
