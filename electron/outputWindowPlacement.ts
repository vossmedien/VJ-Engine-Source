import { screen, type BrowserWindow, type Display } from "electron";
import type { OutputWindowLayout } from "./outputWindowLayout";

export function resolveOutputDisplay(displayId?: number | null): Display {
  const displays = screen.getAllDisplays();

  return (
    displays.find((candidate) => candidate.id === displayId) ??
    screen.getPrimaryDisplay()
  );
}

export function showOutputWindowOnDisplay(
  window: BrowserWindow,
  display: Display,
  currentDisplayId: number | null,
  layout: OutputWindowLayout,
): void {
  const needsMove = currentDisplayId !== display.id;

  if (window.isMinimized()) {
    window.restore();
  }

  if (needsMove || !layout.fullscreen) {
    window.setFullScreen(false);
    window.setBounds(layout.bounds);
  }

  window.show();
  window.moveTop();
  if (layout.fullscreen) {
    window.setFullScreen(true);
  } else {
    window.focus();
  }
}
