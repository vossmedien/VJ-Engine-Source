import type http from "node:http";

export type RemotePlayerCommand = {
  type: string;
  [key: string]: unknown;
};

export type RemoteOperationResult = {
  ok: boolean;
  status: number;
  payload: unknown;
};

export type RemoteAction =
  | { type: "tap-bpm" }
  | { type: "toggle-bpm-lock" }
  | { type: "start-live" }
  | { type: "start-system-audio" }
  | { type: "start-simulator" }
  | { type: "stop-beatclock" }
  | { type: "set-visual-offset"; offsetMs: number };

export type RemoteServerOptions = {
  token: string;
  staticRoot: string;
  port: number;
  bindHost?: string;
  stateBroadcastCoalesceMs?: number;
  websocketHighWaterMarkBytes?: number;
  getPlayerState: () => unknown;
  getBeatClockState: () => unknown;
  getBuildProvenance?: () => unknown;
  dispatchPlayerCommand: (command: RemotePlayerCommand) => unknown;
  dispatchRemoteAction: (action: RemoteAction) => void;
  openOutput: (displayId?: number) => unknown;
  closeOutput: () => unknown;
  resetPlaybackSession: () => unknown;
  getDisplays: () => unknown;
  getLibraryClips: () => unknown;
  getLibraryPlaybackClip?: (assetId: string) => unknown;
  getRuntimePaths: () => unknown;
  listWorkerJobFailures?: () => unknown;
  acknowledgeWorkerJobFailures?: (ids?: string[]) => unknown;
  refreshLibrary: () => unknown;
  deleteLibraryAsset: (assetId: string) => unknown;
  acceptLibraryAssetReview?: (assetId: string) => unknown;
  getLibraryTrackCatalog?: () => unknown | Promise<unknown>;
  getLibraryTrackLinks?: (assetId: string) => unknown | Promise<unknown>;
  updateLibraryTrackLinks?: (
    assetId: string,
    update: unknown,
  ) => unknown | Promise<unknown>;
  getProviderOpsStatus?: () => unknown;
  getTrackProviderStatus?: () => Promise<unknown>;
  recognizeWithShazamKit?: () => Promise<unknown>;
  importTrackSetlist?: (payload: unknown) => Promise<unknown>;
  clearTrackSetlist?: () => unknown;
  setActiveTrackSetlist?: (payload: unknown) => Promise<unknown>;
  selectTrackSource?: (payload: unknown) => Promise<unknown>;
  startCuratorRun?: (payload: unknown) => unknown;
  listCuratorRuns?: () => unknown;
  getCuratorRun?: (id: string) => unknown;
  cancelCuratorRun?: (id: string) => unknown;
  createUploadSession?: (baseUrl: string) => unknown | Promise<unknown>;
  getUploadSession?: (id: string, token?: string) => unknown;
  listUploadSessions?: () => unknown;
  cancelUploadFile?: (
    id: string,
    token: string | undefined,
    fileId: string,
  ) => RemoteOperationResult;
  cancelUploadFileByRemote?: (
    id: string,
    fileId: string,
  ) => RemoteOperationResult;
  receiveUploadFile?: (
    id: string,
    token: string | undefined,
    requestUrl: URL,
    request: http.IncomingMessage,
  ) => Promise<RemoteOperationResult>;
  startAiVideoJob?: (payload: unknown) => unknown;
  listAiVideoJobs?: () => unknown;
  getAiVideoBudget?: () => unknown;
  getAiVideoJob?: (id: string) => unknown;
  cancelAiVideoJob?: (id: string) => unknown;
  listAiReferenceImages?: () => unknown;
  receiveAiReferenceImage?: (
    requestUrl: URL,
    request: http.IncomingMessage,
  ) => Promise<RemoteOperationResult>;
  getAiReferenceImageFile?: (id: string) => {
    filePath: string;
    mimeType: string;
  } | null;
  startEventModeRun?: (payload: unknown) => unknown;
  listEventModeRuns?: () => unknown;
  getEventModeRun?: (id: string) => unknown;
  cancelEventModeRun?: (id: string) => unknown;
  startTrackPregenerationRun?: (payload: unknown) => Promise<unknown>;
  listTrackPregenerationRuns?: () => unknown;
  getTrackPregenerationRun?: (id: string) => unknown;
  cancelTrackPregenerationRun?: (id: string) => unknown;
  getEventSetStatus?: () => unknown;
  connectPlaylistCurator?: (locale: "de" | "en") => Promise<unknown>;
  syncEventSets?: () => Promise<unknown>;
  activateEventSet?: (payload: {
    eventSetId: string;
    versionId: string;
    mode: "manual" | "spotify-live";
  }) => unknown;
  setEventSetMode?: (mode: "manual" | "spotify-live") => unknown;
  stepEventSet?: (delta: -1 | 1) => unknown;
  controlEventSetPlayback?: (
    action: "start-set" | "pause" | "resume" | "next" | "previous",
  ) => Promise<unknown>;
  prepareEventSet?: (config: {
    targetPerTrack: number;
    poolTarget: number;
    includeAi: boolean;
    aiBudgetUsd: number;
    aiCostConfirmed: boolean;
  }) => unknown;
  cancelEventSetPreparation?: (jobId: string) => unknown;
  resumeEventSetPreparation?: (jobId: string) => unknown;
  resolveMediaPath: (
    assetId: string,
    kind: "proxy" | "poster" | "thumbnail",
  ) => string | null;
};

export type RemoteTransportMetrics = {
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

export type RemoteServerStatus = {
  clientBuildId: string;
  enabled: boolean;
  host: string;
  port: number;
  localUrl: string;
  lanUrl: string;
  token?: string;
  tokenRequired: boolean;
  transport: RemoteTransportMetrics;
  websocketClients: number;
};
