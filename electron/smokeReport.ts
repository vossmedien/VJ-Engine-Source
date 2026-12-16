import { BrowserWindow } from "electron";
import path from "node:path";
import { listDisplays } from "./displays";
import { runHardeningSmoke } from "./hardeningSmoke";
import { runLibrarySmoke } from "./librarySmoke";
import { runOutputWindowSmoke } from "./outputWindowSmoke";
import type { PlayerState } from "./playerState";
import type { RemoteServer } from "./remoteServer";
import { runRemoteSmoke } from "./remoteSmoke";
import { smokeRemoteStatus } from "./smokeRemoteStatus";

type RuntimePaths = { root: string; cache: string; logs: string; temp: string };

export async function buildSmokeReport({
  createMainWindow,
  createOutputWindow,
  appVersion,
  getPlayerState,
  isHardeningSmokeRun,
  isLibrarySmokeRun,
  isOutputSmokeRun,
  isRemoteSmokeRun,
  paths,
  projectRoot,
  buildProvenance,
  remote,
}: {
  appVersion: string;
  createMainWindow: (options?: { show?: boolean }) => BrowserWindow;
  createOutputWindow: (
    displayId?: number,
    options?: { show?: boolean },
  ) => BrowserWindow;
  getPlayerState: () => PlayerState;
  isHardeningSmokeRun: boolean;
  isLibrarySmokeRun: boolean;
  isOutputSmokeRun: boolean;
  isRemoteSmokeRun: boolean;
  paths: RuntimePaths;
  projectRoot: string;
  buildProvenance: unknown;
  remote: RemoteServer;
}) {
  const playerState = getPlayerState();

  return {
    ok: true,
    app: "vj-engine",
    appVersion,
    architecture: process.arch,
    process: "electron-main",
    buildProvenance,
    projectRoot,
    paths,
    displays: listDisplays(),
    playlistClips: playerState.playlist.length,
    playlistSource: playerState.controls.libraryStatus.activeSource,
    libraryReadyCount: playerState.controls.libraryStatus.readyCount,
    libraryErrorCount: playerState.controls.libraryStatus.errorCount,
    hardening: playerState.hardening,
    outputSmoke: isOutputSmokeRun
      ? await runOutputWindowSmoke({
          createMainWindow,
          createOutputWindow,
          getOutputOpen: () => getPlayerState().outputOpen,
        })
      : undefined,
    remote: smokeRemoteStatus(remote.status(false)),
    remoteSmoke: isRemoteSmokeRun
      ? await runRemoteSmoke(remote, {
          appRoot: path.join(__dirname, ".."),
          runtimeRoot: paths.root,
        })
      : undefined,
    librarySmoke: isLibrarySmokeRun ? runLibrarySmoke() : undefined,
    hardeningSmoke: isHardeningSmokeRun ? runHardeningSmoke() : undefined,
  };
}
