import { ipcMain, shell } from "electron";
import type { EventSetRuntime } from "./eventSetRuntime";
import type { EventSetPreparationConfig } from "./eventSetDomain";
import { normalizeRecord } from "./recordUtils";

export function registerEventSetIpc(
  ensureRuntime: () => EventSetRuntime,
): void {
  ipcMain.handle("eventSets:status", () => ensureRuntime().status());
  ipcMain.handle("eventSets:connect", async (_event, locale: unknown) => {
    const url = ensureRuntime().connectionUrl(locale === "en" ? "en" : "de");
    await shell.openExternal(url);
    return { url };
  });
  ipcMain.handle(
    "eventSets:completeConnection",
    (_event, callbackUrl: string) =>
      ensureRuntime().completeConnection(String(callbackUrl)),
  );
  ipcMain.handle("eventSets:disconnect", () => ensureRuntime().disconnect());
  ipcMain.handle("eventSets:sync", () => ensureRuntime().sync());
  ipcMain.handle("eventSets:activate", (_event, payload: unknown) => {
    const value = normalizeRecord(payload);
    return ensureRuntime().activate({
      eventSetId: String(value.eventSetId ?? ""),
      versionId: String(value.versionId ?? ""),
      mode: value.mode === "spotify-live" ? "spotify-live" : "manual",
    });
  });
  ipcMain.handle("eventSets:setMode", (_event, mode: unknown) =>
    ensureRuntime().setMode(
      mode === "spotify-live" ? "spotify-live" : "manual",
    ),
  );
  ipcMain.handle("eventSets:manualStep", (_event, delta: unknown) =>
    ensureRuntime().manualStep(Number(delta) < 0 ? -1 : 1),
  );
  ipcMain.handle("eventSets:playback", (_event, action: unknown) => {
    if (!isPlaybackAction(action))
      throw new Error("event_set_playback_action_invalid");
    return ensureRuntime().playback(action);
  });
  ipcMain.handle("eventSets:prepare", (_event, config: unknown) =>
    ensureRuntime().prepare(
      normalizeRecord(config) as Partial<EventSetPreparationConfig>,
    ),
  );
  ipcMain.handle("eventSets:cancelPreparation", (_event, jobId: string) =>
    ensureRuntime().cancelPreparation(String(jobId)),
  );
  ipcMain.handle("eventSets:resumePreparation", (_event, jobId: string) =>
    ensureRuntime().resumePreparation(String(jobId)),
  );
}

function isPlaybackAction(
  value: unknown,
): value is "start-set" | "pause" | "resume" | "next" | "previous" {
  return (
    value === "start-set" ||
    value === "pause" ||
    value === "resume" ||
    value === "next" ||
    value === "previous"
  );
}
