import { findDuplicatePlaylistClip } from "./playlistDedupe";
import { RemoteServer } from "./remoteServer";
import { registerInProcessRemote } from "./remoteServerInProcessHarness.testUtils";

export type TestClip = {
  assetId?: string;
  durationSeconds?: number;
  id: string;
  providerId?: string;
  title: string;
  source: string;
};

export type TestState = {
  activeLayer: "A" | "B";
  lastCommand?: Record<string, unknown>;
  layers: Record<"A" | "B", { clipId: string | null }>;
  playlist: TestClip[];
  selectedClipId: string | null;
  sessionResets?: number;
  trackContext?: unknown;
  uploadCancelled?: string;
};

export const clipA = { id: "clip-a", source: "provider", title: "Clip A" };
export const clipB = { id: "clip-b", source: "provider", title: "Clip B" };
export const clipC = { id: "clip-c", source: "provider", title: "Clip C" };
export const longAsset = {
  assetId: "asset-long",
  durationSeconds: 660,
  id: "asset-long",
  source: "provider",
  title: "Long Library Asset",
};
export const longPlaybackSegment = {
  assetId: "asset-long",
  durationSeconds: 45,
  id: "asset-long:seg:auto_window_1",
  source: "provider",
  title: "Long Library Asset · 2:34-3:19",
};
export const existingAiSegment = {
  assetId: "asset-ai-old",
  durationSeconds: 8,
  id: "asset-ai-old:seg:0000",
  providerId: "ai-google",
  source: "provider",
  title: "AI Crowd in einem Club. Style: photorealistic live-action footage.",
};
export const duplicateAiLibraryClip = {
  assetId: "asset-ai-new",
  durationSeconds: 8,
  id: "asset-ai-new",
  providerId: "ai-google",
  source: "provider",
  title: "AI Crowd in einem Club",
};
export async function createRemoteRuntime(
  patch: Partial<TestState> = {},
  options: {
    clearTrackSetlist?: () => unknown;
    importTrackSetlist?: (payload: unknown) => Promise<unknown>;
    setActiveTrackSetlist?: (payload: unknown) => Promise<unknown>;
    cancelTrackPregenerationRun?: (id: string) => unknown;
    getTrackPregenerationRun?: (id: string) => unknown;
    listTrackPregenerationRuns?: () => unknown;
    recognizeWithShazamKit?: () => Promise<unknown>;
    startTrackPregenerationRun?: (payload: unknown) => Promise<unknown>;
    libraryClips?: TestClip[];
    playbackClipForAsset?: (assetId: string) => TestClip | null;
  } = {},
): Promise<{
  commandUrl: string;
  remote: RemoteServer;
  state: TestState;
  statusUrl: string;
  uploadCancelUrl: string;
  uploadSessionsUrl: string;
  setlistUrl: string;
  setlistActiveUrl: string;
  shazamRecognizeUrl: string;
  pregenerationRunsUrl: string;
  pregenerationRunBaseUrl: string;
}> {
  const state: TestState = {
    activeLayer: "A",
    layers: {
      A: { clipId: "clip-a" },
      B: { clipId: "clip-b" },
    },
    playlist: patch.playlist ?? [clipA, clipB],
    selectedClipId: "clip-a",
    ...patch,
  };
  const remote = new RemoteServer({
    closeOutput: () => state,
    deleteLibraryAsset: () => state,
    dispatchPlayerCommand: (command) => {
      applyTestCommand(state, command);
      return state;
    },
    dispatchRemoteAction: () => undefined,
    getBeatClockState: () => null,
    getDisplays: () => [],
    getLibraryClips: () => options.libraryClips ?? [clipC],
    getLibraryPlaybackClip: (assetId) =>
      options.playbackClipForAsset?.(String(assetId)) ?? null,
    getPlayerState: () => state,
    getRuntimePaths: () => ({}),
    clearTrackSetlist: options.clearTrackSetlist,
    importTrackSetlist: options.importTrackSetlist,
    setActiveTrackSetlist: options.setActiveTrackSetlist,
    cancelTrackPregenerationRun: options.cancelTrackPregenerationRun,
    getTrackPregenerationRun: options.getTrackPregenerationRun,
    listTrackPregenerationRuns: options.listTrackPregenerationRuns,
    recognizeWithShazamKit: options.recognizeWithShazamKit,
    startTrackPregenerationRun: options.startTrackPregenerationRun,
    listUploadSessions: () => [testUploadSession("processing")],
    openOutput: () => state,
    port: 0,
    refreshLibrary: () => state,
    resetPlaybackSession: () => {
      state.sessionResets = (state.sessionResets ?? 0) + 1;
      state.playlist = [];
      state.selectedClipId = null;
      return state;
    },
    resolveMediaPath: () => null,
    staticRoot: process.cwd(),
    token: "test-token",
    cancelUploadFileByRemote: (sessionId, fileId) => {
      state.uploadCancelled = `${sessionId}/${fileId}`;
      return {
        ok: true,
        payload: { ok: true, session: testUploadSession("cancelled") },
        status: 200,
      };
    },
  });
  const baseUrl = registerInProcessRemote(remote);
  const token = encodeURIComponent("test-token");

  return {
    commandUrl: `${baseUrl}/api/remote/command?token=${token}`,
    remote,
    state,
    statusUrl: `${baseUrl}/api/remote/status?token=${token}`,
    setlistUrl: `${baseUrl}/api/track-sources/manual-setlist?token=${token}`,
    setlistActiveUrl: `${baseUrl}/api/track-sources/manual-setlist/active?token=${token}`,
    shazamRecognizeUrl: `${baseUrl}/api/track-sources/shazamkit/recognize-once?token=${token}`,
    pregenerationRunsUrl: `${baseUrl}/api/track-pregeneration/runs?token=${token}`,
    pregenerationRunBaseUrl: `${baseUrl}/api/track-pregeneration/runs`,
    uploadCancelUrl: `${baseUrl}/api/uploads/upload_1/files/file_1/cancel?token=${token}`,
    uploadSessionsUrl: `${baseUrl}/api/uploads/sessions?token=${token}`,
  };
}

export function testUploadSession(status: string): Record<string, unknown> {
  return {
    expiresAt: "2026-07-04T10:30:00.000Z",
    files: [
      {
        createdAt: "2026-07-04T10:00:00.000Z",
        id: "file_1",
        name: "phone.mov",
        playNext: true,
        sizeBytes: 1024,
        status,
      },
    ],
    id: "upload_1",
  };
}

export function applyTestCommand(
  state: TestState,
  command: Record<string, unknown>,
): void {
  state.lastCommand = command;

  if (command.type === "enqueue-clip" && isTestClip(command.clip)) {
    ensureTestClipQueued(state, command.clip);
  }

  if (command.type === "queue-clip-next" && isTestClip(command.clip)) {
    const clip = ensureTestClipQueued(state, command.clip);
    const beforeClipId = testQueueNextBeforeClipId(state, clip.id);

    if (beforeClipId !== undefined) {
      reorderTestPlaylist(state, clip.id, beforeClipId);
    }
  }

  if (command.type === "play-library-clip" && isTestClip(command.clip)) {
    const clip = ensureTestClipQueued(state, command.clip);
    state.selectedClipId = clip.id;
    state.layers[state.activeLayer].clipId = clip.id;
  }

  if (command.type === "reorder-playlist") {
    reorderTestPlaylist(
      state,
      String(command.clipId),
      command.beforeClipId ? String(command.beforeClipId) : null,
    );
  }

  if (command.type === "play-clip") {
    state.selectedClipId = String(command.clipId);
    state.layers[state.activeLayer].clipId = String(command.clipId);
  }

  if (command.type === "remove-clip") {
    const clipId = String(command.clipId);
    state.playlist = state.playlist.filter((clip) => clip.id !== clipId);
    if (state.selectedClipId === clipId) {
      state.selectedClipId = state.playlist[0]?.id ?? null;
    }
    for (const layer of ["A", "B"] as const) {
      if (state.layers[layer].clipId === clipId) {
        state.layers[layer].clipId = state.playlist[0]?.id ?? null;
      }
    }
  }

  if (command.type === "remove-clips" && Array.isArray(command.clipIds)) {
    const clipIds = new Set(command.clipIds.map((clipId) => String(clipId)));
    state.playlist = state.playlist.filter((clip) => !clipIds.has(clip.id));
    if (state.selectedClipId && clipIds.has(state.selectedClipId)) {
      state.selectedClipId = state.playlist[0]?.id ?? null;
    }
    for (const layer of ["A", "B"] as const) {
      const layerClipId = state.layers[layer].clipId;

      if (layerClipId && clipIds.has(layerClipId)) {
        state.layers[layer].clipId = state.playlist[0]?.id ?? null;
      }
    }
  }

  if (command.type === "set-track-context") {
    state.trackContext = command.context;
  }
}

export function ensureTestClipQueued(
  state: TestState,
  clip: TestClip,
): TestClip {
  const queuedClip = findDuplicatePlaylistClip(state.playlist, clip);

  if (queuedClip) {
    return queuedClip;
  }

  state.playlist = [...state.playlist, clip];
  return clip;
}

export function testQueueNextBeforeClipId(
  state: TestState,
  clipId: string,
): string | null | undefined {
  const clipIds = state.playlist
    .filter((clip) => clip.source !== "diagnostic")
    .map((clip) => clip.id);

  if (!clipIds.includes(clipId)) {
    return undefined;
  }

  const activeClipId = state.layers[state.activeLayer].clipId;
  const selectedOrActive =
    activeClipId && clipIds.includes(activeClipId)
      ? activeClipId
      : state.selectedClipId && clipIds.includes(state.selectedClipId)
        ? state.selectedClipId
        : (clipIds[0] ?? null);

  if (!selectedOrActive || selectedOrActive === clipId) {
    return null;
  }

  const withoutClip = clipIds.filter((id) => id !== clipId);
  const activeIndex = withoutClip.indexOf(selectedOrActive);

  return activeIndex >= 0 ? (withoutClip[activeIndex + 1] ?? null) : null;
}

export function reorderTestPlaylist(
  state: TestState,
  clipId: string,
  beforeClipId: string | null,
): void {
  const clip = state.playlist.find((item) => item.id === clipId);

  if (!clip) {
    return;
  }

  const withoutClip = state.playlist.filter((item) => item.id !== clipId);
  const beforeIndex = beforeClipId
    ? withoutClip.findIndex((item) => item.id === beforeClipId)
    : -1;
  const insertIndex = beforeIndex >= 0 ? beforeIndex : withoutClip.length;

  state.playlist = [
    ...withoutClip.slice(0, insertIndex),
    clip,
    ...withoutClip.slice(insertIndex),
  ];
}

export function isTestClip(value: unknown): value is TestClip {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as TestClip).id === "string" &&
    typeof (value as TestClip).title === "string"
  );
}
