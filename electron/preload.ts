import { contextBridge, ipcRenderer } from "electron";
import type { PlayerState } from "./playerState";
import {
  applyPlayerStateDelta,
  hasPlayerStateSnapshotMetadataShape,
  resolvePlayerStateSnapshot,
  runPlayerStateResync,
  type PlayerStateDeltaEnvelope,
  type PlayerStateSnapshotMetadata,
} from "./playerStateTransport";

type RuntimePaths = {
  root: string;
  cache: string;
  logs: string;
  temp: string;
};

type BridgePlayerCommand = {
  type: string;
  [key: string]: unknown;
};

type BridgeRemoteAction = {
  type: string;
  [key: string]: unknown;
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

type SystemAudioError = {
  message: string;
  diagnostic?: string;
};

type LibraryAssetPatch = {
  title?: unknown;
  folderId?: unknown;
};

let cachedPlayerState: PlayerState | null = null;
let cachedPlayerStateRevision: number | null = null;
let pendingPlayerStateLoad: Promise<unknown> | null = null;

function loadAndCachePlayerState(): Promise<unknown> {
  if (pendingPlayerStateLoad) return pendingPlayerStateLoad;

  const request = ipcRenderer.invoke("player:getState").then((response) => {
    const resolution = resolvePlayerStateSnapshot(
      cachedPlayerState,
      cachedPlayerStateRevision,
      response,
    );
    if (resolution) {
      cachedPlayerState = resolution.state;
      cachedPlayerStateRevision = resolution.revision;
      return resolution.state;
    }
    if (hasPlayerStateShape(response) && cachedPlayerStateRevision === null) {
      cachedPlayerState = response;
      return response;
    }
    return cachedPlayerState ?? response;
  });
  pendingPlayerStateLoad = request;
  const clearPendingRequest = () => {
    if (pendingPlayerStateLoad === request) pendingPlayerStateLoad = null;
  };
  void request.then(clearPendingRequest, clearPendingRequest);
  return request;
}

const api = {
  getRuntimePaths: (): Promise<RuntimePaths> =>
    ipcRenderer.invoke("runtime:getPaths"),
  getBuildProvenance: () => ipcRenderer.invoke("runtime:getBuildProvenance"),
  getDisplays: () => ipcRenderer.invoke("display:list"),
  getPlayerState: loadAndCachePlayerState,
  dispatchPlayerCommand: (command: BridgePlayerCommand): void => {
    ipcRenderer.send("player:dispatch", command);
  },
  resetPlaybackSession: () => ipcRenderer.invoke("session:resetPlayback"),
  refreshLibrary: () => ipcRenderer.invoke("library:refresh"),
  importLocalLibraryMedia: () => ipcRenderer.invoke("library:importLocalMedia"),
  listLibraryAssets: () => ipcRenderer.invoke("library:listAssets"),
  listLibraryFolders: () => ipcRenderer.invoke("library:listFolders"),
  createLibraryFolder: (name: string) =>
    ipcRenderer.invoke("library:createFolder", name),
  renameLibraryFolder: (folderId: string, name: string) =>
    ipcRenderer.invoke("library:renameFolder", folderId, name),
  updateLibraryAsset: (assetId: string, patch: LibraryAssetPatch) =>
    ipcRenderer.invoke("library:updateAsset", assetId, patch),
  getLibraryTrackCatalog: () => ipcRenderer.invoke("library:getTrackCatalog"),
  getLibraryTrackLinks: (assetId: string) =>
    ipcRenderer.invoke("library:getTrackLinks", assetId),
  updateLibraryTrackLinks: (assetId: string, update: unknown) =>
    ipcRenderer.invoke("library:updateTrackLinks", assetId, update),
  acceptLibraryAssetReview: (assetId: string) =>
    ipcRenderer.invoke("library:acceptReview", assetId),
  deleteLibraryAsset: (assetId: string) =>
    ipcRenderer.invoke("library:deleteAsset", assetId),
  getCapturePermissionStatus: (): Promise<CapturePermissionStatus> =>
    ipcRenderer.invoke("permissions:getCaptureStatus"),
  openSystemAudioSettings: (): Promise<boolean> =>
    ipcRenderer.invoke("permissions:openSystemAudioSettings"),
  getRemoteStatus: () => ipcRenderer.invoke("remote:getStatus"),
  getProviderOpsStatus: () => ipcRenderer.invoke("providers:getStatus"),
  getEventSetStatus: () => ipcRenderer.invoke("eventSets:status"),
  connectPlaylistCurator: (locale: "de" | "en" = "de") =>
    ipcRenderer.invoke("eventSets:connect", locale),
  disconnectPlaylistCurator: () => ipcRenderer.invoke("eventSets:disconnect"),
  syncEventSets: () => ipcRenderer.invoke("eventSets:sync"),
  activateEventSet: (payload: unknown) =>
    ipcRenderer.invoke("eventSets:activate", payload),
  setEventSetMode: (mode: "manual" | "spotify-live") =>
    ipcRenderer.invoke("eventSets:setMode", mode),
  stepEventSet: (delta: -1 | 1) =>
    ipcRenderer.invoke("eventSets:manualStep", delta),
  controlEventSetPlayback: (action: string) =>
    ipcRenderer.invoke("eventSets:playback", action),
  prepareEventSet: (config: unknown) =>
    ipcRenderer.invoke("eventSets:prepare", config),
  cancelEventSetPreparation: (jobId: string) =>
    ipcRenderer.invoke("eventSets:cancelPreparation", jobId),
  resumeEventSetPreparation: (jobId: string) =>
    ipcRenderer.invoke("eventSets:resumePreparation", jobId),
  getTrackProviderStatus: () => ipcRenderer.invoke("trackSources:getStatus"),
  prepareTrackVisualPlan: () =>
    ipcRenderer.invoke("trackSources:prepareVisualPlan"),
  setTrackSourceSelection: (payload: unknown) =>
    ipcRenderer.invoke("trackSources:setSelection", payload),
  importTrackPlanFile: () => ipcRenderer.invoke("trackSources:importPlanFile"),
  openTrackSourceBridgeFolder: () =>
    ipcRenderer.invoke("trackSources:openBridgeFolder"),
  clearTrackPlan: () => ipcRenderer.invoke("trackSources:clearPlan"),
  setActiveTrackPlanTrack: (payload: unknown) =>
    ipcRenderer.invoke("trackSources:setActivePlanTrack", payload),
  startCuratorRun: (payload: unknown) =>
    ipcRenderer.invoke("curator:start", payload),
  cancelCuratorRun: (id: string) => ipcRenderer.invoke("curator:cancel", id),
  listCuratorRuns: () => ipcRenderer.invoke("curator:list"),
  cancelTrackPregenerationRun: (id: string) =>
    ipcRenderer.invoke("trackPregeneration:cancel", id),
  listTrackPregenerationRuns: () =>
    ipcRenderer.invoke("trackPregeneration:list"),
  createUploadSession: () => ipcRenderer.invoke("uploads:createSession"),
  getUploadSession: (id: string, token: string) =>
    ipcRenderer.invoke("uploads:getSession", id, token),
  listUploadSessions: () => ipcRenderer.invoke("uploads:listSessions"),
  cancelUploadFile: (id: string, token: string, fileId: string) =>
    ipcRenderer.invoke("uploads:cancelFile", id, token, fileId),
  startAiVideoJob: (payload: unknown) =>
    ipcRenderer.invoke("ai-video:start", payload),
  cancelAiVideoJob: (id: string) => ipcRenderer.invoke("ai-video:cancel", id),
  listAiVideoJobs: () => ipcRenderer.invoke("ai-video:list"),
  startEventModeRun: (payload: unknown) =>
    ipcRenderer.invoke("event-mode:start", payload),
  cancelEventModeRun: (id: string) =>
    ipcRenderer.invoke("event-mode:cancel", id),
  listEventModeRuns: () => ipcRenderer.invoke("event-mode:list"),
  updateBeatClockState: (state: unknown) =>
    ipcRenderer.send("beat-clock:update", state),
  startNativeSystemAudio: () => ipcRenderer.invoke("system-audio:start"),
  stopNativeSystemAudio: () => ipcRenderer.invoke("system-audio:stop"),
  openOutputWindow: (displayId?: number) =>
    ipcRenderer.invoke("output:open", displayId),
  closeOutputWindow: () => ipcRenderer.invoke("output:close"),
  onPlayerState: (
    callback: (
      state: unknown,
      update?: {
        kind: "delta" | "snapshot";
        revision: number | null;
      },
    ) => void,
  ) => {
    let active = true;
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: unknown,
      metadata: PlayerStateSnapshotMetadata,
    ) => {
      if (
        hasPlayerStateShape(state) &&
        hasPlayerStateSnapshotMetadataShape(metadata)
      ) {
        const resolution = resolvePlayerStateSnapshot(
          cachedPlayerState,
          cachedPlayerStateRevision,
          { ...metadata, state },
        );
        if (!resolution?.applied) return;
        cachedPlayerState = resolution.state;
        cachedPlayerStateRevision = resolution.revision;
      } else if (
        hasPlayerStateShape(state) &&
        cachedPlayerStateRevision === null
      ) {
        cachedPlayerState = state;
      } else {
        return;
      }
      callback(state, {
        kind: "snapshot",
        revision: cachedPlayerStateRevision,
      });
    };
    const deltaListener = (
      _event: Electron.IpcRendererEvent,
      envelope: PlayerStateDeltaEnvelope,
    ) => {
      const applied = applyPlayerStateDelta(
        cachedPlayerState,
        cachedPlayerStateRevision,
        envelope,
      );
      if (!applied) {
        void runPlayerStateResync({
          isActive: () => active,
          load: loadAndCachePlayerState,
          onState: (state) => {
            callback(state, {
              kind: "snapshot",
              revision: cachedPlayerStateRevision,
            });
          },
        });
        return;
      }

      cachedPlayerState = applied.state;
      cachedPlayerStateRevision = applied.revision;
      callback(cachedPlayerState, {
        kind: "delta",
        revision: cachedPlayerStateRevision,
      });
    };

    ipcRenderer.on("player:state", listener);
    ipcRenderer.on("player:state-delta", deltaListener);

    return () => {
      active = false;
      ipcRenderer.off("player:state", listener);
      ipcRenderer.off("player:state-delta", deltaListener);
    };
  },
  onLibraryAssets: (callback: (clips: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, clips: unknown) => {
      callback(clips);
    };

    ipcRenderer.on("library:assets", listener);

    return () => {
      ipcRenderer.off("library:assets", listener);
    };
  },
  onRemoteAction: (callback: (action: BridgeRemoteAction) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      action: BridgeRemoteAction,
    ) => {
      callback(action);
    };

    ipcRenderer.on("remote:action", listener);

    return () => {
      ipcRenderer.off("remote:action", listener);
    };
  },
  onEventSetStatus: (callback: (status: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: unknown) => {
      callback(status);
    };
    ipcRenderer.on("event-sets:status", listener);
    return () => ipcRenderer.off("event-sets:status", listener);
  },
  onClosePreviewShortcut: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("ui:close-preview", listener);
    return () => ipcRenderer.off("ui:close-preview", listener);
  },
  onNativeSystemAudioFrame: (callback: (frame: SystemAudioFrame) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      frame: SystemAudioFrame,
    ) => {
      callback(frame);
    };

    ipcRenderer.on("system-audio:frame", listener);

    return () => {
      ipcRenderer.off("system-audio:frame", listener);
    };
  },
  onNativeSystemAudioError: (callback: (error: SystemAudioError) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      error: SystemAudioError,
    ) => {
      callback(error);
    };

    ipcRenderer.on("system-audio:error", listener);

    return () => {
      ipcRenderer.off("system-audio:error", listener);
    };
  },
  versions: {
    chrome: process.versions.chrome,
    electron: process.versions.electron,
    node: process.versions.node,
  },
};

contextBridge.exposeInMainWorld("vjEngine", api);

function hasPlayerStateShape(value: unknown): value is PlayerState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<PlayerState>;
  return Boolean(state.visual && state.layers && Array.isArray(state.playlist));
}
