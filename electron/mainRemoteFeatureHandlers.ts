import type { AiReferenceImages } from "./aiReferenceImages";
import type { AiVideoJobs } from "./aiVideoJobs";
import type { EventSetRuntime } from "./eventSetRuntime";
import type { LibraryTrackChoice } from "./libraryTrackLinkTypes";
import { normalizeRecord } from "./recordUtils";
import type { TrackPregenerationQueue } from "./trackPregenerationQueue";
import type { UploadController } from "./uploadController";

export function createRemoteJobHandlers(options: {
  aiVideoJobs: () => AiVideoJobs;
  libraryTrackChoices: () => Promise<readonly LibraryTrackChoice[]>;
  referenceImages: () => AiReferenceImages;
  trackPregeneration: () => TrackPregenerationQueue;
  uploads: () => UploadController;
}) {
  return {
    createUploadSession: async (baseUrl: string) =>
      options
        .uploads()
        .createSession(baseUrl, await options.libraryTrackChoices()),
    getUploadSession: (id: string, token?: string) =>
      options.uploads().getSession(id, token),
    listUploadSessions: () => options.uploads().listSessions(),
    cancelUploadFile: (id: string, token: string | undefined, fileId: string) =>
      options.uploads().cancelFile(id, token, fileId),
    cancelUploadFileByRemote: (id: string, fileId: string) =>
      options.uploads().cancelFileForRemote(id, fileId),
    receiveUploadFile: (
      id: string,
      token: string | undefined,
      requestUrl: URL,
      request: Parameters<UploadController["receiveFile"]>[3],
    ) => options.uploads().receiveFile(id, token, requestUrl, request),
    startAiVideoJob: (payload: unknown) =>
      options.aiVideoJobs().start(normalizeRecord(payload)),
    listAiVideoJobs: () => options.aiVideoJobs().list(),
    getAiVideoBudget: () => options.aiVideoJobs().budgetSummary(),
    getAiVideoJob: (id: string) => options.aiVideoJobs().get(id),
    cancelAiVideoJob: (id: string) => options.aiVideoJobs().cancel(id),
    listAiReferenceImages: () => options.referenceImages().list(),
    receiveAiReferenceImage: (
      requestUrl: URL,
      request: Parameters<AiReferenceImages["receive"]>[1],
    ) => options.referenceImages().receive(requestUrl, request),
    getAiReferenceImageFile: (id: string) => {
      const image = options.referenceImages().get(id);
      return image
        ? { filePath: image.filePath, mimeType: image.mimeType }
        : null;
    },
    startEventModeRun: (payload: unknown) =>
      options.aiVideoJobs().startEventRun(normalizeRecord(payload)),
    listEventModeRuns: () => options.aiVideoJobs().listEventRuns(),
    getEventModeRun: (id: string) => options.aiVideoJobs().getEventRun(id),
    cancelEventModeRun: (id: string) =>
      options.aiVideoJobs().cancelEventRun(id),
    startTrackPregenerationRun: (payload: unknown) =>
      options.trackPregeneration().start(normalizeRecord(payload)),
    listTrackPregenerationRuns: () => options.trackPregeneration().list(),
    getTrackPregenerationRun: (id: string) =>
      options.trackPregeneration().get(id),
    cancelTrackPregenerationRun: (id: string) =>
      options.trackPregeneration().cancel(id),
  };
}

export function createRemoteEventSetHandlers(options: {
  openExternal: (url: string) => Promise<unknown>;
  runtime: () => EventSetRuntime;
}) {
  return {
    getEventSetStatus: () => options.runtime().status(),
    connectPlaylistCurator: async (locale: "de" | "en") => {
      const url = options.runtime().connectionUrl(locale);
      await options.openExternal(url);
      return { url };
    },
    syncEventSets: () => options.runtime().sync(),
    activateEventSet: (payload: Parameters<EventSetRuntime["activate"]>[0]) =>
      options.runtime().activate(payload),
    setEventSetMode: (mode: Parameters<EventSetRuntime["setMode"]>[0]) =>
      options.runtime().setMode(mode),
    stepEventSet: (delta: -1 | 1) => options.runtime().manualStep(delta),
    controlEventSetPlayback: (
      action: Parameters<EventSetRuntime["playback"]>[0],
    ) => options.runtime().playback(action),
    prepareEventSet: (config: Parameters<EventSetRuntime["prepare"]>[0]) =>
      options.runtime().prepare(config),
    cancelEventSetPreparation: (id: string) =>
      options.runtime().cancelPreparation(id),
    resumeEventSetPreparation: (id: string) =>
      options.runtime().resumePreparation(id),
  };
}
