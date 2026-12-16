import { dialog, ipcMain, shell, systemPreferences } from "electron";
import fs from "node:fs";
import path from "node:path";
import { registerLibraryManagementIpc } from "./libraryManagement";
import { normalizeRecord } from "./recordUtils";
import type { RemoteServer } from "./remoteServer";
import type { UploadSessionStatus } from "./uploadController";
import type { PlayerCommand, PlayerState, MediaClip } from "./playerState";
import type { TrackSourceCoordinator } from "./trackSourceCoordinator";
import type { CuratorJobs } from "./curatorJobs";
import type { TrackPregenerationQueue } from "./trackPregenerationQueue";
import type { UploadController } from "./uploadController";
import type { AiVideoJobs } from "./aiVideoJobs";
import { listDisplays } from "./displays";
import { providerOpsStatus } from "./providerOps";
import type { LibraryTrackChoiceCatalog } from "./libraryTrackLinkTypes";
import {
  LibraryTrackLinkConflictError,
  readLibraryTrackLinkState,
  replaceManualLibraryTrackLinks,
} from "./libraryTrackLinkManagement";

type RuntimePaths = { root: string; cache: string; logs: string; temp: string };

export function registerMainIpcHandlers({
  closeOutputWindow,
  createOutputWindow,
  dispatchPlayerCommand,
  ensureAiVideoJobs,
  ensureCuratorJobs,
  ensureRemoteServer,
  ensureRuntimePaths,
  ensureTrackSourceCoordinator,
  ensureTrackPregenerationQueue,
  ensureUploadController,
  getPlayerState,
  getPlayerStateSnapshot,
  getBuildProvenance,
  getLibraryTrackCatalog,
  getRuntimePaths,
  loadLibraryClipsForRemote,
  macosScreenCaptureSettingsUrl,
  refreshLibraryPlaylist,
  refreshTrackContextRuntime,
  resetPlaybackSession,
  startMainSystemAudio,
  stopMainSystemAudio,
  updateBeatClockState,
}: {
  closeOutputWindow: (reason?: string) => void;
  createOutputWindow: (displayId?: number) => unknown;
  dispatchPlayerCommand: (command: PlayerCommand) => PlayerState;
  ensureAiVideoJobs: () => AiVideoJobs;
  ensureCuratorJobs: () => CuratorJobs;
  ensureRemoteServer: () => Promise<RemoteServer>;
  ensureRuntimePaths: () => RuntimePaths;
  ensureTrackSourceCoordinator: () => TrackSourceCoordinator;
  ensureTrackPregenerationQueue: () => TrackPregenerationQueue;
  ensureUploadController: () => UploadController;
  getPlayerState: () => PlayerState;
  getPlayerStateSnapshot: () => unknown;
  getBuildProvenance: () => unknown;
  getLibraryTrackCatalog: () => Promise<LibraryTrackChoiceCatalog>;
  getRuntimePaths: () => RuntimePaths | null;
  loadLibraryClipsForRemote: (remote: RemoteServer) => MediaClip[];
  macosScreenCaptureSettingsUrl: string;
  refreshLibraryPlaylist: (options: {
    mode: "append-new" | "replace";
  }) => PlayerState;
  refreshTrackContextRuntime: () => Promise<void>;
  resetPlaybackSession: () => PlayerState;
  startMainSystemAudio: () => Promise<{ ok: boolean; error?: string }>;
  stopMainSystemAudio: () => void;
  updateBeatClockState: (state: unknown) => void;
}): void {
  ipcMain.handle(
    "runtime:getPaths",
    () => getRuntimePaths() ?? ensureRuntimePaths(),
  );
  ipcMain.handle("display:list", () => listDisplays());
  ipcMain.handle("player:getState", () => getPlayerStateSnapshot());
  ipcMain.handle("runtime:getBuildProvenance", () => getBuildProvenance());
  ipcMain.handle("remote:getStatus", async () => {
    const server = await ensureRemoteServer();
    return server.status(true);
  });
  ipcMain.handle("providers:getStatus", () => providerOpsStatus());
  ipcMain.handle("trackSources:getStatus", () =>
    ensureTrackSourceCoordinator().status(),
  );
  ipcMain.handle("trackSources:prepareVisualPlan", () =>
    ensureTrackSourceCoordinator().prepareVisualPlan(),
  );
  ipcMain.handle("trackSources:openBridgeFolder", async () => {
    const bridgePath = [
      path.join(process.resourcesPath, "bridges"),
      path.resolve(__dirname, "..", "bridges"),
      path.resolve(process.cwd(), "bridges"),
    ].find(fs.existsSync);
    if (!bridgePath) return { ok: false, error: "bridge_folder_missing" };
    const error = await shell.openPath(bridgePath);
    return error ? { ok: false, error } : { ok: true };
  });
  ipcMain.handle(
    "trackSources:setSelection",
    async (_event, payload: unknown) => {
      const result = ensureTrackSourceCoordinator().setSourceSelection(payload);
      await refreshTrackContextRuntime();
      return result;
    },
  );
  ipcMain.handle("trackSources:importPlanFile", async () => {
    const selection = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [
        {
          name: "DJ track plans",
          extensions: [
            "nml",
            "xml",
            "m3u",
            "m3u8",
            "pls",
            "csv",
            "tsv",
            "txt",
            "crate",
          ],
        },
      ],
    });
    if (selection.canceled || !selection.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    try {
      const result = ensureTrackSourceCoordinator().importSetlistFile(
        selection.filePaths[0],
      );
      if (result.ok) await refreshTrackContextRuntime();
      return result;
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error ? error.message : "track_plan_import_failed",
      };
    }
  });
  ipcMain.handle("trackSources:clearPlan", async () => {
    const result = ensureTrackSourceCoordinator().clearSetlist();
    await refreshTrackContextRuntime();
    return result;
  });
  ipcMain.handle(
    "trackSources:setActivePlanTrack",
    async (_event, payload: unknown) => {
      const result =
        ensureTrackSourceCoordinator().setActiveSetlistTrack(payload);
      if (result.ok) await refreshTrackContextRuntime();
      return result;
    },
  );
  ipcMain.handle("curator:start", (_event, payload: unknown) => {
    return ensureCuratorJobs().start(normalizeRecord(payload));
  });
  ipcMain.handle("curator:cancel", (_event, id: string) => {
    return ensureCuratorJobs().cancel(id);
  });
  ipcMain.handle("curator:list", () => ensureCuratorJobs().list());
  ipcMain.handle("trackPregeneration:cancel", (_event, id: string) => {
    return ensureTrackPregenerationQueue().cancel(id);
  });
  ipcMain.handle("trackPregeneration:list", () => {
    return ensureTrackPregenerationQueue().list();
  });
  ipcMain.handle("uploads:createSession", async () => {
    const server = await ensureRemoteServer();
    const status = server.status(false);
    const baseUrl = `http://${status.host}:${status.port}/`;
    return ensureUploadController().createSession(
      baseUrl,
      (await getLibraryTrackCatalog()).choices,
    );
  });
  ipcMain.handle("uploads:getSession", (_event, id: string, token: string) => {
    return ensureUploadController().getSession(id, token);
  });
  ipcMain.handle("uploads:listSessions", () => {
    return ensureUploadController().listSessions(true);
  });
  ipcMain.handle(
    "uploads:cancelFile",
    (_event, id: string, token: string, fileId: string) => {
      const result = ensureUploadController().cancelFile(id, token, fileId);
      const payload = result.payload as {
        error?: string;
        session?: UploadSessionStatus;
      };

      if (!result.ok) {
        throw new Error(payload.error ?? "upload_cancel_failed");
      }

      return payload.session ?? null;
    },
  );
  ipcMain.handle("ai-video:start", (_event, payload: unknown) => {
    return ensureAiVideoJobs().start(normalizeRecord(payload));
  });
  ipcMain.handle("ai-video:cancel", (_event, id: string) => {
    return ensureAiVideoJobs().cancel(id);
  });
  ipcMain.handle("ai-video:list", () => ensureAiVideoJobs().list());
  ipcMain.handle("event-mode:start", (_event, payload: unknown) => {
    return ensureAiVideoJobs().startEventRun(normalizeRecord(payload));
  });
  ipcMain.handle("event-mode:cancel", (_event, id: string) => {
    return ensureAiVideoJobs().cancelEventRun(id);
  });
  ipcMain.handle("event-mode:list", () => ensureAiVideoJobs().listEventRuns());
  ipcMain.on("beat-clock:update", (_event, state: unknown) => {
    updateBeatClockState(state);
  });
  ipcMain.handle("system-audio:start", () => startMainSystemAudio());
  ipcMain.handle("system-audio:stop", () => {
    stopMainSystemAudio();
    return { ok: true };
  });
  ipcMain.on("player:dispatch", (_event, command: PlayerCommand) => {
    dispatchPlayerCommand(command);
  });
  ipcMain.handle("session:resetPlayback", () => resetPlaybackSession());
  ipcMain.handle("library:refresh", async () => {
    await ensureRemoteServer();
    return refreshLibraryPlaylist({ mode: "append-new" });
  });
  ipcMain.handle("library:importLocalMedia", async () => {
    const selection = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "Video",
          extensions: ["mp4", "mov", "webm", "mkv"],
        },
      ],
    });
    if (selection.canceled || selection.filePaths.length === 0) {
      return { canceled: true, session: null };
    }
    return {
      canceled: false,
      session: await ensureUploadController().importLocalFiles(
        selection.filePaths,
      ),
    };
  });
  ipcMain.handle("library:listAssets", async () =>
    loadLibraryClipsForRemote(await ensureRemoteServer()),
  );
  ipcMain.handle("library:getTrackCatalog", () => getLibraryTrackCatalog());
  ipcMain.handle("library:getTrackLinks", (_event, assetId: unknown) =>
    readLibraryTrackLinkState(
      (getRuntimePaths() ?? ensureRuntimePaths()).root,
      assetId,
    ),
  );
  ipcMain.handle(
    "library:updateTrackLinks",
    async (_event, assetId: unknown, update: unknown) => {
      try {
        const catalog = await getLibraryTrackCatalog();
        const result = replaceManualLibraryTrackLinks(
          (getRuntimePaths() ?? ensureRuntimePaths()).root,
          assetId,
          update,
          catalog.choices,
        );
        refreshLibraryPlaylist({ mode: "replace" });
        return { ok: true, result };
      } catch (error) {
        if (error instanceof LibraryTrackLinkConflictError) {
          return {
            ok: false,
            error: error.code,
            status: 409,
            current: error.current,
          };
        }
        throw error;
      }
    },
  );
  registerLibraryManagementIpc({
    getRuntimeRoot: () => (getRuntimePaths() ?? ensureRuntimePaths()).root,
    refreshLibrary: () => refreshLibraryPlaylist({ mode: "replace" }),
  });
  ipcMain.handle("permissions:getCaptureStatus", () => {
    if (process.platform !== "darwin") {
      return {
        microphone: "granted",
        screen: "granted",
      };
    }

    return {
      microphone: systemPreferences.getMediaAccessStatus("microphone"),
      screen: systemPreferences.getMediaAccessStatus("screen"),
    };
  });
  ipcMain.handle("permissions:openSystemAudioSettings", async () => {
    if (process.platform !== "darwin") {
      return false;
    }
    await shell.openExternal(macosScreenCaptureSettingsUrl);
    return true;
  });
  ipcMain.handle("output:open", (_event, displayId?: number) => {
    createOutputWindow(Number.isFinite(displayId) ? displayId : undefined);
    return getPlayerState();
  });
  ipcMain.handle("output:close", () => {
    closeOutputWindow("control-ipc");
    return getPlayerState();
  });
}
