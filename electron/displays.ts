import { screen } from "electron";

export type DisplayInfo = {
  id: number;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
  primary: boolean;
};

export function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id;

  return screen.getAllDisplays().map((display, index) => ({
    id: display.id,
    label:
      display.id === primaryId
        ? `Display ${index + 1} (Primary)`
        : `Display ${index + 1}`,
    width: display.bounds.width,
    height: display.bounds.height,
    x: display.bounds.x,
    y: display.bounds.y,
    primary: display.id === primaryId,
  }));
}
