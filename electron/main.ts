import { app, BrowserWindow, shell } from "electron";
import path from "node:path";
import { resolveLibraryMediaPath } from "./library";
import { acceptLibraryAssetReview } from "./libraryManagement";
import { buildLibraryTrackChoiceCatalog } from "./libraryTrackCatalog";
import { createLibraryTrackLinkRuntime } from "./libraryTrackLinkRuntime";
import { listDisplays } from "./displays";
import { AiReferenceImages } from "./aiReferenceImages";
import { AiVideoJobs } from "./aiVideoJobs";
import { readBuildProvenance } from "./buildProvenance";
import type { CuratorRunRequest } from "./curatorJobs";
import { loadEnvLocal } from "./envLocal";
import { configureMainCommandLine } from "./mainCommandLine";
import { registerEventSetIpc } from "./eventSetIpc";
import { registerMainIpcHandlers } from "./mainIpcHandlers";
import {
  createMainEventSetCoordinator,
  type MainEventSetCoordinator,
} from "./mainEventSetCoordinator";
import { MainHardeningRuntime } from "./mainHardeningRuntime";
import { MainCuratorRuntime } from "./mainCuratorRuntime";
import {
  MainMediaRuntime,
  type MainLibrarySyncOptions,
} from "./mainMediaRuntime";
import { resetMainPlaybackSession } from "./mainPlaybackReset";
import { MainSetAutopilotWatchdog } from "./mainSetAutopilotWatchdog";
import type { EventSetRuntime } from "./eventSetRuntime";
import { createRendererBeatClockUpdater } from "./mainBeatClockInput";
import { createMainNativeOutput } from "./mainNativeOutput";
import {
  createRemoteEventSetHandlers,
  createRemoteJobHandlers,
} from "./mainRemoteFeatureHandlers";
import { createMainSystemAudioRuntime } from "./mainSystemAudioRuntime";
import { MainTrackSourceRuntime } from "./mainTrackSourceRuntime";
import { createMainWindowManager } from "./mainWindowManager";
import { providerOpsStatus } from "./providerOps";
import { buildSmokeReport } from "./smokeReport";
import { startTrackContextRuntime } from "./trackContextRuntime";
import type { TrackContextRuntime } from "./trackContextRuntime";
import { TrackPregenerationQueue } from "./trackPregenerationQueue";
import { SqliteTrackPregenerationStore } from "./trackPregenerationStore";
import { createTrackProviderRemoteHandlers } from "./trackProviderRemoteHandlers";
import {
  configureMediaPermissions,
  configureSystemAudioCapture,
} from "./mediaPermissions";
import {
  createInitialPlayerState,
  type MediaClip,
  reducePlayerState,
  type PlayerCommand,
  type PlayerState,
} from "./playerState";
import { isFastPlayerStateCommand } from "./playerStateTransport";
import { resolveProjectRoot } from "./projectRoot";
import { normalizeRecord } from "./recordUtils";
import { RemoteServer, type RemoteAction } from "./remoteServer";
import { readOrCreateRemoteToken } from "./remoteToken";
import {
  ensureRuntimePaths as ensureRuntimePathFolders,
  type RuntimePaths,
} from "./runtimePaths";
import { UploadController } from "./uploadController";
import { WorkerRunner } from "./workerRunner";
import {
  acknowledgeWorkerJobFailures,
  listWorkerJobFailures,
} from "./workerJobFailures";
const isSmokeRun = process.env.VJ_ENGINE_SMOKE === "1";
const isOutputSmokeRun = process.env.VJ_ENGINE_SMOKE_OUTPUT === "1";
const isRemoteSmokeRun = process.env.VJ_ENGINE_SMOKE_REMOTE === "1";
const isLibrarySmokeRun = process.env.VJ_ENGINE_SMOKE_LIBRARY === "1";
const isHardeningSmokeRun = process.env.VJ_ENGINE_SMOKE_HARDENING === "1";
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const macosScreenCaptureSettingsUrl =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
const buildProvenance = readBuildProvenance({
  appVersion: app.getVersion(),
  configuredPath: process.env.VJ_ENGINE_BUILD_PROVENANCE_PATH,
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
});
const CURATOR_RUN_HISTORY_LIMIT = 24;
configureMainCommandLine(app);
let runtimePaths: RuntimePaths | null = null;
let playerState: PlayerState = createInitialPlayerState([]);
let remoteServer: RemoteServer | null = null;
let workerRunner: WorkerRunner | null = null;
let uploadController: UploadController | null = null;
let aiReferenceImages: AiReferenceImages | null = null;
let aiVideoJobs: AiVideoJobs | null = null;
let trackContextPoller: TrackContextRuntime | null = null;
let trackPregenerationQueue: TrackPregenerationQueue | null = null;
let eventSetCoordinator: MainEventSetCoordinator | null = null;
const nativeOutput = createMainNativeOutput(
  () => (runtimePaths ?? ensureRuntimePaths()).root,
);
const windows = createMainWindowManager({
  beforeOutputOpen: () => {
    trackPregenerationQueue?.cancelRunning(
      "Track pregeneration stopped for live output.",
    );
  },
  broadcastRemote: (mode) => remoteServer?.broadcast(mode),
  devServerUrl,
  getPlayerState: () => playerState,
  getRemoteStatus: (includeToken) => remoteServer?.status(includeToken) ?? null,
  nativeOutput,
  refreshHardeningSnapshot: (reason, options) => {
    refreshHardeningSnapshot(reason, options);
  },
  safeRefreshHardeningSnapshot,
  setPlayerState: (state) => {
    playerState = state;
  },
});
const systemAudio = createMainSystemAudioRuntime({
  broadcastRemote: () => remoteServer?.broadcast(),
  broadcastRemoteBeatClock: () => remoteServer?.broadcastBeatClock(),
  sendError: (error) => windows.sendToMain("system-audio:error", error),
  sendFrame: (frame) => windows.sendToMain("system-audio:frame", frame),
});
const hardening = new MainHardeningRuntime({
  getRuntimePaths: () => runtimePaths ?? ensureRuntimePaths(),
  getPlayerState: () => playerState,
  setPlayerState: (state) => {
    playerState = state;
  },
  getRemoteStatus: () => remoteServer?.status(false) ?? null,
  broadcast: windows.broadcastPlayerState,
});
const media: MainMediaRuntime = new MainMediaRuntime({
  getRuntimeRoot: () => (runtimePaths ?? ensureRuntimePaths()).root,
  getRemote: () => remoteServer,
  getPlayerState: () => playerState,
  setPlayerState: (state) => {
    playerState = state;
  },
  getAutopilotSnapshot: () => curatorRuntime.sessions().load(),
  hasActiveAutopilotRun: () => curatorRuntime.hasActiveSetRun(),
  refreshHardening: (reason, options) =>
    refreshHardeningSnapshot(reason, options),
  broadcastPlayerState: windows.broadcastPlayerState,
  sendLibraryAssets: (clips) => windows.sendToMain("library:assets", clips),
});
const curatorRuntime: MainCuratorRuntime = new MainCuratorRuntime({
  worker: ensureWorkerRunner,
  runtimeRoot: () => (runtimePaths ?? ensureRuntimePaths()).root,
  getPlayerState: () => playerState,
  refreshLibrary: (options) => media.refresh(options),
  aiVideoJobs: ensureAiVideoJobs,
  trackPregenerationQueue: () => trackPregenerationQueue,
});
const trackSources = new MainTrackSourceRuntime({
  eventSetStatus: () => ensureEventSetRuntime().status(),
  getLibraryClips: () => media.cachedClips(),
  getPlayerState: () => playerState,
  getRuntimeRoot: () => (runtimePaths ?? ensureRuntimePaths()).root,
  onWarmVisualChanged: (assetId) => nativeOutput.prepareAsset(assetId),
});
const setAutopilotWatchdog = new MainSetAutopilotWatchdog({
  remoteAvailable: () => remoteServer !== null,
  hasActiveSetRun: () => curatorRuntime.hasActiveSetRun(),
  store: () => curatorRuntime.sessions(),
  getPlayerState: () => playerState,
  aiJobs: ensureAiVideoJobs,
  refreshLibrary: (options) => media.refresh(options),
  startCuratorRun,
});
function ensureRuntimePaths(): RuntimePaths {
  runtimePaths = ensureRuntimePathFolders(app.getPath("userData"));
  return runtimePaths;
}
function ensureWorkerRunner(): WorkerRunner {
  if (workerRunner) {
    return workerRunner;
  }

  const paths = runtimePaths ?? ensureRuntimePaths();
  const projectRoot = resolveProjectRoot(app.getAppPath(), {
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });
  loadEnvLocal(projectRoot, app.getPath("userData"), { allowProjectEnv: !app.isPackaged });
  workerRunner = new WorkerRunner({
    projectRoot,
    dataDir: paths.root,
  });
  return workerRunner;
}
function ensureCuratorJobs(): ReturnType<MainCuratorRuntime["jobs"]> {
  return curatorRuntime.jobs();
}
function startCuratorRun(
  request: CuratorRunRequest,
): ReturnType<MainCuratorRuntime["start"]> {
  return curatorRuntime.start(request);
}
function cancelCuratorRun(
  id: string,
): ReturnType<MainCuratorRuntime["cancel"]> {
  return curatorRuntime.cancel(id);
}
const shouldPauseAutomaticTrackPregeneration = () =>
  Boolean(
    playerState.playing ||
    playerState.outputOpen ||
    curatorRuntime.shouldPauseTrackPregeneration(),
  );

function shouldPauseTrackPregenerationForSetAutopilot(): boolean {
  return curatorRuntime.shouldPauseTrackPregeneration();
}

function ensureUploadController(): UploadController {
  if (uploadController) {
    return uploadController;
  }

  uploadController = new UploadController({
    runtimeRoot: (runtimePaths ?? ensureRuntimePaths()).root,
    worker: ensureWorkerRunner(),
    onAssetReady: (assetId, playNext) => {
      media.handleReadyAsset(assetId, playNext);
    },
  });
  return uploadController;
}

function ensureAiVideoJobs(): AiVideoJobs {
  if (aiVideoJobs) {
    return aiVideoJobs;
  }

  aiVideoJobs = new AiVideoJobs({
    runtimeRoot: (runtimePaths ?? ensureRuntimePaths()).root,
    worker: ensureWorkerRunner(),
    onAssetReady: (assetId, playNext) => {
      media.handleReadyAsset(assetId, playNext);
    },
    resolveReferenceImages: (ids) => ensureAiReferenceImages().resolve(ids),
  });
  return aiVideoJobs;
}

function ensureAiReferenceImages(): AiReferenceImages {
  aiReferenceImages ??= new AiReferenceImages(
    (runtimePaths ?? ensureRuntimePaths()).root,
  );
  return aiReferenceImages;
}

async function getLibraryTrackCatalog() {
  const paths = runtimePaths ?? ensureRuntimePaths();
  let trackSourceStatus = null;
  try {
    trackSourceStatus = await trackSources.coordinator().status();
  } catch {
    // The durable local catalog remains available if a live source is offline.
  }
  return buildLibraryTrackChoiceCatalog({
    runtimeRoot: paths.root,
    trackSources: trackSourceStatus,
  });
}

function ensureTrackPregenerationQueue(): TrackPregenerationQueue {
  const root = (runtimePaths ?? ensureRuntimePaths()).root;
  trackPregenerationQueue ??= new TrackPregenerationQueue({
    getTrackProviderStatus: () => trackSources.coordinator().status(),
    startCuratorRun: (request) => startCuratorRun(request),
    getCuratorRun: (id) => ensureCuratorJobs().get(id),
    cancelCuratorRun: (id) => cancelCuratorRun(id),
    startEventModeRun: (request) => ensureAiVideoJobs().startEventRun(request),
    getEventModeRun: (id) => ensureAiVideoJobs().getEventRun(id),
    cancelEventModeRun: (id) => ensureAiVideoJobs().cancelEventRun(id),
    onTaskSourceCompleted: ({ task, source }) => {
      const assetIds =
        source === "curator" ? task.curatorAssetIds : task.eventAssetIds;
      if (media.queuePregeneratedAssets(assetIds)) {
        return;
      }
      refreshLibraryPlaylist({ mode: "append-context", targetCount: 3 });
    },
    onRunSettled: () =>
      refreshLibraryPlaylist({ mode: "append-context", targetCount: 3 }),
    shouldPauseDiscovery: shouldPauseTrackPregenerationForSetAutopilot,
    store: new SqliteTrackPregenerationStore(root),
  });
  return trackPregenerationQueue;
}

function ensureEventSetRuntime(): EventSetRuntime {
  if (eventSetCoordinator) return eventSetCoordinator.runtime;
  const root = (runtimePaths ?? ensureRuntimePaths()).root;
  eventSetCoordinator = createMainEventSetCoordinator({
    runtimeRoot: root,
    appVersion: app.getVersion(),
    curatorJobs: ensureCuratorJobs(),
    aiVideoJobs: ensureAiVideoJobs(),
    playbackEnabled: () => trackSources.playbackEnabled(),
    queueAssets: (currentAssetIds, nextAssetIds) =>
      media.queueEventSetAssets(currentAssetIds, nextAssetIds),
    onStatus: (status) => {
      windows.sendToMain("event-sets:status", status);
      remoteServer?.broadcast();
    },
  });
  eventSetCoordinator.runtime.start();
  return eventSetCoordinator.runtime;
}

async function refreshTrackContextRuntimeNow(): Promise<void> {
  await trackContextPoller?.refreshOnce();
  remoteServer?.broadcast();
}

async function ensureRemoteServer(): Promise<RemoteServer> {
  if (remoteServer) {
    return remoteServer;
  }

  const paths = runtimePaths ?? ensureRuntimePaths();
  remoteServer = new RemoteServer({
    token: readOrCreateRemoteToken(paths.root),
    staticRoot: path.join(__dirname, "../dist"),
    port: Number(process.env.VJ_ENGINE_REMOTE_PORT || 0),
    bindHost: process.env.VJ_ENGINE_REMOTE_BIND_HOST,
    getPlayerState: () => playerState,
    getBeatClockState: () =>
      systemAudio.current(playerState.controls.trackContext),
    getBuildProvenance: () => buildProvenance,
    dispatchPlayerCommand: (command) =>
      dispatchPlayerCommand(command as PlayerCommand),
    dispatchRemoteAction: broadcastRemoteAction,
    openOutput: (displayId?: number) => {
      windows.createOutputWindow(
        Number.isFinite(displayId) ? displayId : undefined,
      );
      return playerState;
    },
    closeOutput: () => {
      windows.closeOutputWindow("remote-command");
      return playerState;
    },
    resetPlaybackSession,
    getDisplays: () => listDisplays(),
    getLibraryClips: () => media.cachedClips(),
    getLibraryPlaybackClip: (assetId) =>
      remoteServer ? media.playbackClip(remoteServer, String(assetId)) : null,
    getRuntimePaths: () => runtimePaths ?? ensureRuntimePaths(),
    refreshLibrary: () => refreshLibraryPlaylist({ mode: "replace" }),
    deleteLibraryAsset: (assetId) => {
      media.deleteAsset(String(assetId));
      return playerState;
    },
    acceptLibraryAssetReview: (assetId) => {
      acceptLibraryAssetReview(paths.root, assetId);
      return refreshLibraryPlaylist({ mode: "replace" });
    },
    getLibraryTrackCatalog,
    ...createLibraryTrackLinkRuntime({
      getCatalog: getLibraryTrackCatalog,
      refreshLibrary: () => refreshLibraryPlaylist({ mode: "replace" }),
      runtimeRoot: paths.root,
    }),
    getProviderOpsStatus: () => providerOpsStatus(),
    ...createTrackProviderRemoteHandlers({
      provider: () => trackSources.coordinator(),
      refresh: refreshTrackContextRuntimeNow,
    }),
    listWorkerJobFailures: () =>
      listWorkerJobFailures((runtimePaths ?? ensureRuntimePaths()).root),
    acknowledgeWorkerJobFailures: (ids) => {
      const result = acknowledgeWorkerJobFailures(
        (runtimePaths ?? ensureRuntimePaths()).root,
        ids,
      );
      refreshHardeningSnapshot("worker-errors-acknowledged", {
        broadcast: false,
      });
      return result;
    },
    startCuratorRun: (payload) =>
      startCuratorRun(normalizeRecord(payload) as CuratorRunRequest),
    listCuratorRuns: () => ensureCuratorJobs().list(CURATOR_RUN_HISTORY_LIMIT),
    getCuratorRun: (id) => ensureCuratorJobs().get(id),
    cancelCuratorRun: (id) => cancelCuratorRun(id),
    ...createRemoteJobHandlers({
      aiVideoJobs: ensureAiVideoJobs,
      libraryTrackChoices: async () => (await getLibraryTrackCatalog()).choices,
      referenceImages: ensureAiReferenceImages,
      trackPregeneration: ensureTrackPregenerationQueue,
      uploads: ensureUploadController,
    }),
    ...createRemoteEventSetHandlers({
      openExternal: (url) => shell.openExternal(url),
      runtime: ensureEventSetRuntime,
    }),
    resolveMediaPath: (assetId, kind) =>
      resolveLibraryMediaPath(paths.root, assetId, kind),
  });
  await remoteServer.start();
  return remoteServer;
}
function loadLibraryClipsForRemote(remote: RemoteServer): MediaClip[] {
  return media.loadClips(remote);
}

function refreshLibraryPlaylist(
  options: MainLibrarySyncOptions = {},
): PlayerState {
  media.refresh(options);
  eventSetCoordinator?.reapply();
  return playerState;
}

function refreshHardeningSnapshot(
  reason: string,
  options: { broadcast?: boolean } = {},
): PlayerState {
  return hardening.refresh(reason, options);
}

function safeRefreshHardeningSnapshot(reason: string): PlayerState {
  return hardening.safeRefresh(reason);
}

function dispatchPlayerCommand(command: PlayerCommand): PlayerState {
  if (command.type === "set-playing" && command.playing) {
    trackPregenerationQueue?.cancelRunning(
      "Track pregeneration stopped for live playback.",
    );
  }

  playerState = reducePlayerState(playerState, command);

  if (command.type === "set-party-mode") {
    refreshHardeningSnapshot("party-mode-change", { broadcast: false });
  }

  windows.broadcastPlayerState(
    isFastPlayerStateCommand(command) ? "fast" : "full",
  );
  return playerState;
}

const updateRendererBeatClockState = createRendererBeatClockUpdater({
  onLiveAudioChange: (active) => trackSources.setLiveAudioInputActive(active),
  onLiveAudioStarted: () => {
    dispatchPlayerCommand({ type: "set-track-context", context: null });
    dispatchPlayerCommand({
      type: "set-scheduler-settings",
      settings: { shuffle: true },
    });
  },
  onSourceModeChanged: () => {
    refreshLibraryPlaylist({ mode: "replace" });
    void refreshTrackContextRuntimeNow();
  },
  updateSystemAudio: systemAudio.update,
});

function resetPlaybackSession(): PlayerState {
  return resetMainPlaybackSession({
    curatorJobs: ensureCuratorJobs(),
    cancelCuratorRun,
    trackPregenerationQueue,
    aiVideoJobs,
    clearAutopilotSession: () => curatorRuntime.sessions().clearAll(),
    resetActiveSetTarget: () => media.resetActiveSetTarget(),
    getPlayerState: () => playerState,
    setPlayerState: (state) => {
      playerState = state;
    },
    broadcast: windows.broadcastPlayerState,
  });
}

function broadcastRemoteAction(action: RemoteAction): void {
  if (action.type === "start-system-audio") {
    void systemAudio.start();
  }

  if (action.type === "stop-beatclock") {
    systemAudio.stop();
  }

  windows.sendRemoteAction(action);
}

registerMainIpcHandlers({
  closeOutputWindow: windows.closeOutputWindow,
  createOutputWindow: windows.createOutputWindow,
  dispatchPlayerCommand,
  ensureAiVideoJobs,
  ensureCuratorJobs,
  ensureRemoteServer,
  ensureRuntimePaths,
  ensureTrackSourceCoordinator: () => trackSources.coordinator(),
  ensureTrackPregenerationQueue,
  ensureUploadController,
  getPlayerState: () => playerState,
  getPlayerStateSnapshot: windows.getPlayerStateSnapshot,
  getBuildProvenance: () => buildProvenance,
  getLibraryTrackCatalog,
  getRuntimePaths: () => runtimePaths,
  loadLibraryClipsForRemote,
  macosScreenCaptureSettingsUrl,
  refreshLibraryPlaylist,
  refreshTrackContextRuntime: refreshTrackContextRuntimeNow,
  resetPlaybackSession,
  startMainSystemAudio: systemAudio.start,
  stopMainSystemAudio: systemAudio.stop,
  updateBeatClockState: updateRendererBeatClockState,
});
registerEventSetIpc(ensureEventSetRuntime);

app.on("open-url", (event, url) => {
  if (!url.startsWith("vjengine://playlist-curator/")) return;
  event.preventDefault();
  void ensureEventSetRuntime().completeConnection(url);
});

void app
  .whenReady()
  .then(async () => {
    const paths = ensureRuntimePaths();
    const projectRoot = resolveProjectRoot(app.getAppPath(), {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
    });
    loadEnvLocal(projectRoot, app.getPath("userData"), { allowProjectEnv: !app.isPackaged });
    configureMediaPermissions(devServerUrl);
    configureSystemAudioCapture();
    const remote = await ensureRemoteServer();
    media.refresh();
    ensureEventSetRuntime();
    refreshHardeningSnapshot("startup", { broadcast: false });

    if (isSmokeRun) {
      console.log(
        JSON.stringify(
          await buildSmokeReport({
            appVersion: app.getVersion(),
            createMainWindow: windows.createMainWindow,
            createOutputWindow: (displayId, options) => {
              const output = windows.createOutputWindow(displayId, options);
              if (!output) {
                throw new Error("Electron output smoke opened native output");
              }
              return output;
            },
            getPlayerState: () => playerState,
            isHardeningSmokeRun,
            isLibrarySmokeRun,
            isOutputSmokeRun,
            isRemoteSmokeRun,
            paths,
            projectRoot,
            buildProvenance,
            remote,
          }),
          null,
          2,
        ),
      );
      systemAudio.stopHelper();
      await remote.stop();
      app.exit(0);
      return;
    }

    windows.createMainWindow();
    hardening.start();
    setAutopilotWatchdog.start();
    setAutopilotWatchdog.resume();
    trackContextPoller = startTrackContextRuntime({
      dispatch: dispatchPlayerCommand,
      loadStatus: () => trackSources.coordinator().status(),
      recognizeFallback: () =>
        trackSources.coordinator().recognizeWithShazamKit(),
      shouldPausePregeneration: shouldPauseAutomaticTrackPregeneration,
      startPregeneration: (request) =>
        ensureTrackPregenerationQueue().start(request),
      syncLibraryForTrack: (context) =>
        refreshLibraryPlaylist({
          mode:
            context.providerId === "spotify" && context.source === "current"
              ? "replace"
              : "append-context",
          targetCount: 3,
        }),
    });

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        windows.createMainWindow();
      }
    });
  })
  .catch((error: unknown) => {
    console.error("[main] startup failed", error);
    app.exit(1);
  });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  hardening.stop();
  setAutopilotWatchdog.stop();
  trackContextPoller?.stop();
  eventSetCoordinator?.runtime.stop();
  systemAudio.stopHelper();
  void trackSources.dispose();
  void remoteServer?.stop();
});
