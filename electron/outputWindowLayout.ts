import type { Display, Rectangle } from "electron";

export type OutputWindowLayout = {
  bounds: Rectangle;
  fullscreen: boolean;
};

export function outputWindowLayout(
  display: Display,
  displayCount: number,
): OutputWindowLayout {
  if (displayCount > 1) {
    return { bounds: display.bounds, fullscreen: true };
  }

  const workArea = display.workArea;
  const scaleFactor = Math.max(1, display.scaleFactor || 1);
  const maxWidth = Math.max(640, workArea.width - 80);
  const maxHeight = Math.max(360, workArea.height - 80);
  let width = Math.min(1280, Math.round(1920 / scaleFactor), maxWidth);
  let height = Math.round((width * 9) / 16);

  if (height > maxHeight) {
    height = maxHeight;
    width = Math.round((height * 16) / 9);
  }

  return {
    bounds: {
      height,
      width,
      x: workArea.x + Math.round((workArea.width - width) / 2),
      y: workArea.y + Math.round((workArea.height - height) / 2),
    },
    fullscreen: false,
  };
}
