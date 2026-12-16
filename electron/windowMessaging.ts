type SendableWebContents = {
  isCrashed?: () => boolean;
  isDestroyed?: () => boolean;
  send: (channel: string, ...payload: unknown[]) => void;
};

type SendableWindow = {
  isDestroyed: () => boolean;
  webContents: SendableWebContents;
};

export function sendToWindow(
  targetWindow: SendableWindow | null,
  channel: string,
  ...payload: unknown[]
): void {
  if (!targetWindow || targetWindow.isDestroyed()) {
    return;
  }

  const { webContents } = targetWindow;

  if (webContents.isDestroyed?.() || webContents.isCrashed?.()) {
    return;
  }

  try {
    webContents.send(channel, ...payload);
  } catch {
    // Renderer reloads can dispose the frame between the checks and send.
  }
}
