import { app, BrowserWindow, screen, shell } from "electron";
import path from "node:path";
import { handleMainWindowOpen } from "./externalNavigation";
import { isOutputCloseShortcut } from "./outputShortcuts";
import { outputWindowCloseAction } from "./outputWindowRecovery";
import {
  resolveOutputDisplay,
  showOutputWindowOnDisplay,
} from "./outputWindowPlacement";
import { outputWindowLayout } from "./outputWindowLayout";
import {
  reducePlayerState,
  type PlayerCommand,
  type PlayerState,
} from "./playerState";
import {
  createPlayerStateSnapshotEnvelope,
  createPlayerStateFastPatch,
  playerStateTransportProtocolVersion,
  type PlayerStateDeltaEnvelope,
  type PlayerStateSnapshotMetadata,
} from "./playerStateTransport";
import type { RemoteAction } from "./remoteServer";
import { sendToWindow } from "./windowMessaging";

type RemoteStatus = {
  clientBuildId?: string;
  port: number;
  token?: string | null;
};

type NativeOutputController = {
  close: () => void;
  isAvailable: () => boolean;
  isOpen: () => boolean;
  open: (
    displayId: number,
    state: PlayerState,
    handlers: {
      onCloseRequest: () => void;
      onExit: (detail: { code: number | null; expected: boolean }) => void;
    },
  ) => boolean;
  update: (state: PlayerState) => void;
};

export type PlayerStateBroadcastMode = "fast" | "full";

type WindowManagerOptions = {
  devServerUrl?: string;
  beforeOutputOpen?: () => void;
  getPlayerState: () => PlayerState;
  setPlayerState: (state: PlayerState) => void;
  getRemoteStatus: (includeToken: boolean) => RemoteStatus | null;
  nativeOutput?: NativeOutputController;
  broadcastRemote: (mode?: PlayerStateBroadcastMode) => void;
  refreshHardeningSnapshot: (
    reason: string,
    options?: { broadcast?: boolean },
  ) => void;
  safeRefreshHardeningSnapshot: (reason: string) => void;
};

export function createMainWindowManager(options: WindowManagerOptions): {
  broadcastPlayerState: (mode?: PlayerStateBroadcastMode) => void;
  closeOutputWindow: (reason?: string) => void;
  createMainWindow: (createOptions?: { show?: boolean }) => BrowserWindow;
  createOutputWindow: (
    displayId?: number,
    createOptions?: { show?: boolean },
  ) => BrowserWindow | null;
  getPlayerStateSnapshot: () => ReturnType<
    typeof createPlayerStateSnapshotEnvelope
  >;
  sendRemoteAction: (action: RemoteAction) => void;
  sendToMain: (channel: string, ...args: unknown[]) => void;
} {
  let mainWindow: BrowserWindow | null = null;
  let outputWindow: BrowserWindow | null = null;
  let outputRecoveryInFlight = false;
  let outputCloseRequested = false;
  let restoreMainWindowAfterOutput = false;
  let appQuitting = false;
  let lastBroadcastState: PlayerState | null = null;
  let playerStateRevision = 0;
  const outputCloseShortcutsDisabled =
    process.env.VJ_ENGINE_DISABLE_OUTPUT_CLOSE_SHORTCUTS === "1";

  app.once("before-quit", () => {
    appQuitting = true;
    options.nativeOutput?.close();
  });

  function setReducedState(command: PlayerCommand): PlayerState {
    const nextState = reducePlayerState(options.getPlayerState(), command);
    options.setPlayerState(nextState);
    return nextState;
  }

  function broadcastPlayerState(mode: PlayerStateBroadcastMode = "full"): void {
    const state = options.getPlayerState();
    if (options.nativeOutput?.isOpen()) {
      options.nativeOutput.update(state);
    }

    const patch =
      mode === "fast"
        ? createPlayerStateFastPatch(lastBroadcastState, state)
        : null;
    const baseRevision = playerStateRevision;
    playerStateRevision += 1;

    for (const window of [mainWindow, outputWindow]) {
      if (patch) {
        const envelope: PlayerStateDeltaEnvelope = {
          baseRevision,
          patch,
          protocolVersion: playerStateTransportProtocolVersion,
          revision: playerStateRevision,
        };
        sendToWindow(window, "player:state-delta", envelope);
      } else {
        const metadata: PlayerStateSnapshotMetadata = {
          protocolVersion: playerStateTransportProtocolVersion,
          revision: playerStateRevision,
        };
        sendToWindow(window, "player:state", state, metadata);
      }
    }

    lastBroadcastState = state;
    options.broadcastRemote(patch ? "fast" : "full");
  }

  function getPlayerStateSnapshot() {
    return createPlayerStateSnapshotEnvelope(
      options.getPlayerState(),
      playerStateRevision,
    );
  }

  function createMainWindow(
    createOptions: { show?: boolean } = {},
  ): BrowserWindow {
    mainWindow = new BrowserWindow({
      width: 1180,
      height: 760,
      minWidth: 960,
      minHeight: 640,
      title: "VJ Engine",
      show: createOptions.show ?? true,
      backgroundColor: "#101116",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) =>
      handleMainWindowOpen(url, (externalUrl) =>
        shell.openExternal(externalUrl),
      ),
    );
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (outputCloseShortcutsDisabled || !isOutputCloseShortcut(input)) return;

      event.preventDefault();
      if (outputWindow && !outputWindow.isDestroyed()) {
        closeOutputWindow(`control-shortcut:${input.key.toLowerCase()}`);
        return;
      }
      sendToWindow(mainWindow, "ui:close-preview");
    });
    void loadAppRoute(mainWindow, "control");

    mainWindow.on("closed", () => {
      mainWindow = null;
    });

    return mainWindow;
  }

  function createOutputWindow(
    displayId?: number,
    createOptions: { show?: boolean } = {},
  ): BrowserWindow | null {
    options.beforeOutputOpen?.();
    const state = options.getPlayerState();
    const display = resolveOutputDisplay(displayId ?? state.outputDisplayId);
    const displayCount = screen.getAllDisplays().length;
    const layout = outputWindowLayout(display, displayCount);
    outputCloseRequested = false;

    if (
      displayCount === 1 &&
      createOptions.show !== false &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible()
    ) {
      restoreMainWindowAfterOutput = true;
      mainWindow.hide();
    }

    if (createOptions.show !== false && options.nativeOutput?.isAvailable()) {
      const opened = options.nativeOutput.open(display.id, state, {
        onCloseRequest: () => closeOutputWindow("native-shortcut"),
        onExit: (detail) => handleNativeOutputExit(display.id, detail),
      });
      if (opened) {
        setReducedState({
          type: "mark-output-open",
          open: true,
          displayId: display.id,
        });
        options.refreshHardeningSnapshot("native-output-opened", {
          broadcast: false,
        });
        broadcastPlayerState();
        return null;
      }
    }

    if (outputWindow && !outputWindow.isDestroyed()) {
      showOutputWindowOnDisplay(
        outputWindow,
        display,
        state.outputDisplayId,
        layout,
      );
      setReducedState({
        type: "mark-output-open",
        open: true,
        displayId: display.id,
      });
      options.refreshHardeningSnapshot("output-focused", { broadcast: false });
      broadcastPlayerState();
      return outputWindow;
    }

    const { bounds } = layout;

    const createdOutputWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      fullscreen: layout.fullscreen,
      focusable: true,
      frame: false,
      resizable: false,
      show: createOptions.show ?? true,
      autoHideMenuBar: true,
      title: "VJ Engine Output",
      backgroundColor: "#000000",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    outputWindow = createdOutputWindow;

    createdOutputWindow.webContents.setWindowOpenHandler(() => ({
      action: "deny",
    }));
    createdOutputWindow.webContents.on("page-title-updated", (event) => {
      event.preventDefault();
      createdOutputWindow.setTitle("VJ Engine Output");
    });
    createdOutputWindow.webContents.on("before-input-event", (event, input) => {
      if (!outputCloseShortcutsDisabled && isOutputCloseShortcut(input)) {
        event.preventDefault();
        closeOutputWindow(`shortcut:${input.key.toLowerCase()}`);
      }
    });
    createdOutputWindow.webContents.on(
      "render-process-gone",
      (_event, details) => {
        recoverOutputWindow(
          display.id,
          `${details.reason}:${details.exitCode}`,
        );
      },
    );
    void loadAppRoute(createdOutputWindow, "output");

    setReducedState({
      type: "mark-output-open",
      open: true,
      displayId: display.id,
    });
    options.refreshHardeningSnapshot("output-opened", { broadcast: false });

    createdOutputWindow.on("closed", () => {
      if (outputWindow !== createdOutputWindow) {
        return;
      }

      outputWindow = null;
      const closeAction = outputWindowCloseAction({
        appQuitting,
        closeRequested: outputCloseRequested,
        recoveryInFlight: outputRecoveryInFlight,
      });

      if (closeAction === "wait") {
        return;
      }

      if (closeAction === "recover") {
        recoverOutputWindow(display.id, "window-closed");
        return;
      }

      outputCloseRequested = false;
      finalizeOutputClosed("output-closed");
    });

    createdOutputWindow.webContents.once("did-finish-load", () => {
      createdOutputWindow.setTitle("VJ Engine Output");
      broadcastPlayerState();
    });

    broadcastPlayerState();
    return createdOutputWindow;
  }

  function recoverOutputWindow(displayId: number, reason: string): void {
    if (outputRecoveryInFlight) {
      return;
    }

    outputRecoveryInFlight = true;
    setReducedState({ type: "record-output-recovery", reason });
    options.refreshHardeningSnapshot(`output-renderer-recovery:${reason}`, {
      broadcast: false,
    });

    if (outputWindow && !outputWindow.isDestroyed()) {
      outputWindow.destroy();
    }

    setTimeout(() => {
      outputRecoveryInFlight = false;
      createOutputWindow(displayId);
      options.safeRefreshHardeningSnapshot("output-recreated");
    }, 350);
  }

  function handleNativeOutputExit(
    displayId: number,
    detail: { code: number | null; expected: boolean },
  ): void {
    if (appQuitting) return;

    if (outputCloseRequested || detail.expected) {
      outputCloseRequested = false;
      finalizeOutputClosed("native-output-closed");
      return;
    }

    setReducedState({
      type: "record-output-recovery",
      reason: `native-exit:${detail.code ?? "signal"}`,
    });
    options.refreshHardeningSnapshot("native-output-recovery", {
      broadcast: false,
    });
    const timer = setTimeout(() => createOutputWindow(displayId), 350);
    timer.unref();
  }

  function closeOutputWindow(reason = "explicit"): void {
    outputCloseRequested = true;
    setReducedState({ type: "mark-output-open", open: false });
    options.refreshHardeningSnapshot(`output-close-request:${reason}`, {
      broadcast: false,
    });
    broadcastPlayerState();

    if (options.nativeOutput?.isOpen()) {
      options.nativeOutput.close();
      return;
    }

    if (!outputWindow || outputWindow.isDestroyed()) {
      finalizeOutputClosed("output-close-without-window");
      return;
    }

    const windowToClose = outputWindow;
    outputWindow.close();
    setTimeout(() => {
      if (!windowToClose.isDestroyed()) {
        windowToClose.destroy();
      }
    }, 350);
  }

  function finalizeOutputClosed(reason: string): void {
    setReducedState({ type: "mark-output-open", open: false });
    options.refreshHardeningSnapshot(reason, { broadcast: false });
    restoreMainWindowAfterSingleDisplayOutput();
    broadcastPlayerState();
  }

  function restoreMainWindowAfterSingleDisplayOutput(): void {
    if (!restoreMainWindowAfterOutput) {
      return;
    }

    restoreMainWindowAfterOutput = false;
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    mainWindow.show();
    mainWindow.focus();
  }

  function loadAppRoute(
    window: BrowserWindow,
    route: "control" | "output",
  ): Promise<void> {
    const hash = route === "output" ? "/output" : "/";
    const remoteStatus = options.getRemoteStatus(true);

    if (route === "output" && remoteStatus) {
      if (remoteStatus.port > 0 && remoteStatus.token) {
        const url = new URL(`http://127.0.0.1:${remoteStatus.port}/`);
        url.searchParams.set("token", remoteStatus.token);
        if (remoteStatus.clientBuildId) {
          url.searchParams.set("v", remoteStatus.clientBuildId);
        }
        url.hash = hash;
        return window.loadURL(url.toString());
      }
    }

    if (options.devServerUrl) {
      const url = new URL(options.devServerUrl);
      url.hash = hash;
      return window.loadURL(url.toString());
    }

    return window.loadFile(path.join(__dirname, "../dist/index.html"), {
      hash,
    });
  }

  function sendToMain(channel: string, ...args: unknown[]): void {
    sendToWindow(mainWindow, channel, ...args);
  }

  function sendRemoteAction(action: RemoteAction): void {
    for (const window of [mainWindow, outputWindow]) {
      sendToWindow(window, "remote:action", action);
    }
  }

  return {
    broadcastPlayerState,
    closeOutputWindow,
    createMainWindow,
    createOutputWindow,
    getPlayerStateSnapshot,
    sendRemoteAction,
    sendToMain,
  };
}
