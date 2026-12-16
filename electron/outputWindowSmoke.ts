import { screen, type BrowserWindow, type Rectangle } from "electron";

export type OutputWindowSmokeResult = {
  bounds: Rectangle;
  created: boolean;
  fullscreen: boolean;
  fullscreenExpected: boolean;
  outputOpen: boolean;
  outputOpenAfterShortcut: boolean;
  shortcutClosed: boolean;
};

type OutputWindowSmokeOptions = {
  createMainWindow: (options?: { show?: boolean }) => BrowserWindow;
  createOutputWindow: (
    displayId?: number,
    options?: { show?: boolean },
  ) => BrowserWindow;
  getOutputOpen: () => boolean;
};

export async function runOutputWindowSmoke({
  createMainWindow,
  createOutputWindow,
  getOutputOpen,
}: OutputWindowSmokeOptions): Promise<OutputWindowSmokeResult> {
  const main = createMainWindow({ show: false });
  const output = createOutputWindow(undefined, { show: false });

  await Promise.all([waitForWindowLoad(main), waitForWindowLoad(output)]);

  const result = {
    bounds: output.getBounds(),
    created: !output.isDestroyed(),
    fullscreen: output.isFullScreen(),
    fullscreenExpected: screen.getAllDisplays().length > 1,
    outputOpen: getOutputOpen(),
    outputOpenAfterShortcut: true,
    shortcutClosed: false,
  };

  main.webContents.sendInputEvent({
    keyCode: "W",
    modifiers: [process.platform === "darwin" ? "meta" : "control"],
    type: "keyDown",
  });
  result.shortcutClosed = await waitForOutputClosed(output);
  result.outputOpenAfterShortcut = getOutputOpen();

  if (!output.isDestroyed()) {
    output.destroy();
  }
  if (!main.isDestroyed()) {
    main.destroy();
  }

  assertOutputWindowSmokeResult(result);

  return result;
}

export function assertOutputWindowSmokeResult(
  result: OutputWindowSmokeResult,
): void {
  if (
    !result.created ||
    result.fullscreen !== result.fullscreenExpected ||
    !result.outputOpen ||
    !result.shortcutClosed ||
    result.outputOpenAfterShortcut
  ) {
    throw new Error(
      `Output window Command/Ctrl+W smoke failed: ${JSON.stringify({
        created: result.created,
        fullscreen: result.fullscreen,
        fullscreenExpected: result.fullscreenExpected,
        outputOpen: result.outputOpen,
        outputOpenAfterShortcut: result.outputOpenAfterShortcut,
        shortcutClosed: result.shortcutClosed,
      })}`,
    );
  }
}

function waitForWindowLoad(window: BrowserWindow): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    window.webContents.once("did-finish-load", done);
    window.webContents.once("did-fail-load", done);
    setTimeout(done, 5000);
  });
}

function waitForOutputClosed(output: BrowserWindow): Promise<boolean> {
  if (output.isDestroyed()) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(output.isDestroyed()), 1000);
    output.once("closed", () => {
      clearTimeout(timeout);
      resolve(true);
    });
  });
}
