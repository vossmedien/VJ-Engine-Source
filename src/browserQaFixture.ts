import {
  createInitialPlayerState,
  reducePlayerState,
  type MediaClip,
  type PlayerCommand,
  type PlayerState,
} from "./lib/player";
import { createInitialBeatClockState } from "./lib/beatClock";
import {
  installRemoteTransportFixture,
  subscribe,
} from "./browserQaTransportFixture";

const TITLES = [
  "Mitternacht auf der Tanzfläche",
  "Lichtermeer – Übergangsvorschau",
  "Sommernacht mit sehr langer deutscher Beschriftung",
  "Goldene Stunde im Club",
  "Basslinie unter Sternen",
  "Konfetti-Finale",
  "Neonregen",
  "Ruhiger Aufbau vor dem Drop",
];
const THUMBNAILS = [
  "/outputs/smokes/discovery-boundary-evidence/dance-pose-accepted.jpg",
  "/outputs/smokes/discovery-boundary-evidence/christian-concert-accepted.jpg",
  "/outputs/smokes/discovery-boundary-evidence/yacht-dancing-review.jpg",
];

export function installBrowserQaFixture(): void {
  if (!import.meta.env.DEV || window.vjEngine) return;

  const query = new URLSearchParams(window.location.search);
  const queueCount = boundedCount(query.get("qa-queue"), 96, 0, 500);
  const libraryCount = boundedCount(query.get("qa-library"), 200, 0, 500);
  const remoteClients = boundedCount(query.get("qa-clients"), 3, 0, 3);
  let library = Array.from({ length: libraryCount }, (_, index) =>
    qaClip(index),
  );
  let playerState = livePlayerState(
    Array.from({ length: queueCount }, (_, index) => qaClip(index)),
    libraryCount,
    remoteClients,
  );
  let revision = 391;
  const playerListeners = new Set<
    Parameters<NonNullable<Window["vjEngine"]>["onPlayerState"]>[0]
  >();
  const libraryListeners = new Set<(clips: unknown) => void>();
  const eventSetListeners = new Set<(status: EventSetRuntimeStatus) => void>();
  const eventSetStatus = offlineEventSetStatus();

  const emitPlayer = (kind: "delta" | "snapshot" = "snapshot") => {
    const snapshot = structuredClone(playerState);
    for (const listener of playerListeners) {
      listener(snapshot, { kind, revision });
    }
  };
  const emitLibrary = () => {
    const snapshot = structuredClone(library);
    for (const listener of libraryListeners) listener(snapshot);
  };
  const dispatch = (command: PlayerCommand): PlayerState => {
    playerState = reducePlayerState(playerState, command);
    revision += 1;
    emitPlayer(command.type === "scheduler-frame" ? "delta" : "snapshot");
    return structuredClone(playerState);
  };
  const remoteStatus = (): RemoteStatus => ({
    clientBuildId: "qa-client-0.2.0",
    enabled: true,
    host: "127.0.0.1",
    port: 5173,
    localUrl: "http://127.0.0.1:5173",
    lanUrl: "http://192.168.1.20:5173",
    token: "qa-token",
    tokenRequired: true,
    websocketClients: remoteClients,
    transport: {
      backpressureSkips: 0,
      beatMessagesSent: 124,
      bufferedAmountBytes: 0,
      bytesSent: 184_320,
      coalescedBroadcasts: 47,
      controlMessagesSent: 38,
      deltaMessagesSent: 382,
      fullSnapshotsSent: 3,
      highWaterMarkBytes: 262_144,
      maxBufferedAmountBytes: 2_048,
      messagesSent: 547,
      protocolVersion: 1,
      resyncSnapshotsSent: 1,
      revision,
    },
  });
  const remotePayload = () => ({
    beatClockState: createInitialBeatClockState({
      bands: { high: 0.42, low: 0.88, mid: 0.64 },
      beatIndex: 64,
      bpm: 128,
      confidence: 0.96,
      energy: 0.78,
      lastBeatAtMs: Date.now() - 140,
      lockBpm: 128,
      locked: true,
      message: "Live-Audio synchronisiert.",
      mode: "system",
      onset: false,
      phase: 0.42,
      status: "running",
    }),
    buildProvenance: buildProvenance(),
    displays: displays(),
    eventSets: structuredClone(eventSetStatus),
    libraryClips: structuredClone(library),
    playerState: structuredClone(playerState),
    remote: remoteStatus(),
  });

  const api = {
    versions: { chrome: "152.0", electron: "43.2.0", node: "24.19.0" },
    getRuntimePaths: async () => ({
      root: "/qa/runtime",
      cache: "/qa/runtime/cache",
      logs: "/qa/runtime/logs",
      temp: "/qa/runtime/temp",
    }),
    getBuildProvenance: async () => buildProvenance(),
    getDisplays: async () => displays(),
    getPlayerState: async () => structuredClone(playerState),
    dispatchPlayerCommand: (command: PlayerCommand) => dispatch(command),
    resetPlaybackSession: async () =>
      dispatch({
        type: "replace-playlist",
        playlist: [],
        libraryStatus: {
          ...playerState.controls.libraryStatus,
          readyCount: library.length,
        },
      }),
    refreshLibrary: async () => structuredClone(playerState),
    listLibraryAssets: async () => structuredClone(library),
    listLibraryFolders: async () => [
      qaFolder("qa-favorites", "Favoriten für den späten Abend"),
      qaFolder("qa-afterhours", "Afterhours-Auswahl"),
    ],
    createLibraryFolder: async (name: string) => qaFolder("qa-folder", name),
    renameLibraryFolder: async (id: string, name: string) => qaFolder(id, name),
    updateLibraryAsset: async () => structuredClone(library),
    getLibraryTrackCatalog: async () => ({
      generatedAt: new Date().toISOString(),
      choices: [],
    }),
    getLibraryTrackLinks: async (assetId: string) => ({
      assetId,
      revision: 1,
      links: [],
    }),
    updateLibraryTrackLinks: async (assetId: string) => ({
      ok: true,
      result: { assetId, revision: 2, links: [], changed: true },
    }),
    acceptLibraryAssetReview: async () => structuredClone(library),
    deleteLibraryAsset: async (assetId: string) => {
      library = library.filter((clip) => clip.assetId !== assetId);
      emitLibrary();
      return structuredClone(library);
    },
    getCapturePermissionStatus: async () => ({
      microphone: "granted",
      screen: "granted",
    }),
    openSystemAudioSettings: async () => true,
    getRemoteStatus: async () => remoteStatus(),
    getProviderOpsStatus: async () => [],
    getEventSetStatus: async () => structuredClone(eventSetStatus),
    connectPlaylistCurator: async () => ({
      url: "https://shows.example.invalid/connect",
    }),
    disconnectPlaylistCurator: async () => structuredClone(eventSetStatus),
    syncEventSets: async () => structuredClone(eventSetStatus),
    activateEventSet: async () => structuredClone(eventSetStatus),
    setEventSetMode: async () => structuredClone(eventSetStatus),
    stepEventSet: async () => structuredClone(eventSetStatus),
    controlEventSetPlayback: async () => structuredClone(eventSetStatus),
    prepareEventSet: async () => null,
    cancelEventSetPreparation: async () => null,
    resumeEventSetPreparation: async () => null,
    getTrackProviderStatus: async () => emptyTrackProviderStatus(),
    prepareTrackVisualPlan: async () => ({}),
    setTrackSourceSelection: async () => ({ ok: true }),
    importTrackPlanFile: async () => ({ ok: true }),
    openTrackSourceBridgeFolder: async () => ({ ok: true }),
    clearTrackPlan: async () => ({ ok: true }),
    setActiveTrackPlanTrack: async () => ({ ok: true }),
    startCuratorRun: async () => null,
    cancelCuratorRun: async () => null,
    listCuratorRuns: async () => [],
    cancelTrackPregenerationRun: async () => null,
    listTrackPregenerationRuns: async () => [],
    createUploadSession: async () => ({
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      files: [],
      id: "qa-upload",
    }),
    getUploadSession: async () => null,
    listUploadSessions: async () => [],
    cancelUploadFile: async () => null,
    startAiVideoJob: async () => null,
    cancelAiVideoJob: async () => null,
    listAiVideoJobs: async () => [],
    startEventModeRun: async () => null,
    cancelEventModeRun: async () => null,
    listEventModeRuns: async () => [],
    updateBeatClockState: () => undefined,
    startNativeSystemAudio: async () => ({ ok: true }),
    stopNativeSystemAudio: async () => ({ ok: true }),
    openOutputWindow: async (displayId?: number) =>
      dispatch({
        type: "mark-output-open",
        open: true,
        displayId: displayId ?? 0,
      }),
    closeOutputWindow: async () =>
      dispatch({ type: "mark-output-open", open: false }),
    onPlayerState: (
      listener: Parameters<NonNullable<Window["vjEngine"]>["onPlayerState"]>[0],
    ) => subscribe(playerListeners, listener),
    onLibraryAssets: (listener: (clips: unknown) => void) =>
      subscribe(libraryListeners, listener),
    onRemoteAction: () => () => undefined,
    onEventSetStatus: (listener: (status: EventSetRuntimeStatus) => void) =>
      subscribe(eventSetListeners, listener),
    onClosePreviewShortcut: () => () => undefined,
    onNativeSystemAudioFrame: () => () => undefined,
    onNativeSystemAudioError: () => () => undefined,
  } as unknown as NonNullable<Window["vjEngine"]>;

  window.vjEngine = api;
  installRemoteTransportFixture({
    dispatch,
    getLibrary: () => library,
    getPayload: remotePayload,
    getPlayerState: () => playerState,
    setLibrary: (next) => {
      library = next;
      emitLibrary();
    },
  });
}

function qaClip(index: number): MediaClip {
  const suffix = String(index + 1).padStart(3, "0");
  const thumbnailSrc = THUMBNAILS[index % THUMBNAILS.length];
  return {
    assetId: `qa-asset-${suffix}`,
    createdAt: new Date(Date.now() - index * 60_000).toISOString(),
    durationSeconds: 18 + (index % 8),
    id: `qa-clip-${suffix}`,
    posterSrc: thumbnailSrc,
    providerId:
      index % 3 === 0 ? "uploads" : index % 3 === 1 ? "pexels" : "pixabay",
    qualityScore: 0.82 + (index % 9) / 100,
    source: "provider",
    src: "/samples/qa-video.mp4",
    tags: ["live", "party", index % 2 ? "warm" : "cool"],
    thumbnailSrc,
    title: `${TITLES[index % TITLES.length]} ${index + 1}`,
    updatedAt: new Date().toISOString(),
  };
}

function livePlayerState(
  playlist: MediaClip[],
  libraryCount: number,
  remoteClients: number,
): PlayerState {
  const state = createInitialPlayerState(playlist);
  const first = playlist[0] ?? null;
  const second = playlist[1] ?? first;
  return {
    ...state,
    activeLayer: "A",
    controls: {
      ...state.controls,
      libraryStatus: {
        activeSource: "library",
        discoveryStatus: "idle",
        duplicateCount: 2,
        errorCount: 0,
        networkRequired: false,
        readyCount: libraryCount,
      },
      trackContext: {
        artist: "Nova Pulse",
        bpm: 128,
        contextSummary: "Melodischer Aufbau mit klarem Drop",
        durationMs: 242_000,
        genre: "Melodic House",
        id: "qa-track-live",
        isPlaying: true,
        progressMs: 68_000,
        providerId: "spotify",
        source: "current",
        title: "Midnight City Lights",
        trackId: "spotify:qa-live",
      },
    },
    crossfade: 0.32,
    hardening: {
      ...state.hardening,
      health: {
        ...state.hardening.health,
        cache: "ok",
        cacheBytes: 734_003_200,
        cacheFiles: libraryCount,
        issues: [],
        library: "ok",
        logs: "ok",
        output: "ok",
        overall: "ok",
        remote: "ok",
        worker: "ok",
      },
      session: {
        ...state.hardening.session,
        clipsPlayed: 34,
        remoteClients,
        schedulerSwitches: 18,
        uptimeSeconds: 4_821,
      },
      warmup: {
        message: `${playlist.length} Clips vorgeladen`,
        status: "ready",
        targetClipCount: playlist.length,
        warmedClipIds: playlist.map((clip) => clip.id),
      },
    },
    layers: {
      A: {
        clipId: first?.id ?? null,
        error: null,
        key: "A",
        status: first ? "ready" : "empty",
      },
      B: {
        clipId: second?.id ?? null,
        error: null,
        key: "B",
        status: second ? "ready" : "empty",
      },
    },
    outputDisplayId: 0,
    outputOpen: true,
    selectedClipId: first?.id ?? null,
    visual: {
      ...state.visual,
      frame: {
        ...state.visual.frame,
        atMs: Date.now(),
        beatIndex: 64,
        bpm: 128,
        confidence: 0.96,
        mode: "locked",
        phase: 0.42,
      },
      lastSwitchBeat: 56,
      message: "Beat synchronisiert",
      nextSwitchBeat: 72,
      status: "locked",
      switchCount: 18,
    },
  };
}

export function boundedCount(
  raw: string | null,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const value = Number(raw ?? fallback);
  return Number.isInteger(value)
    ? Math.min(maximum, Math.max(minimum, value))
    : fallback;
}

export function qaFolder(id: string, name: string): LibraryFolder {
  const timestamp = new Date().toISOString();
  return { createdAt: timestamp, id, name, updatedAt: timestamp };
}

export function displays(): DisplayInfo[] {
  return [
    {
      height: 1080,
      id: 0,
      label: "Main LED Wall",
      primary: true,
      width: 1920,
      x: 0,
      y: 0,
    },
    {
      height: 900,
      id: 1,
      label: "Preview Monitor",
      primary: false,
      width: 1440,
      x: 1920,
      y: 0,
    },
  ];
}

export function buildProvenance(): BuildProvenance {
  return {
    buildId: "qa-0.2.0-d356256",
    builtAt: "2026-08-28T14:00:00.000Z",
    channel: "qa",
    commitSha: "d356256c5db554f31834a42432c0338a070afc11",
    dirty: true,
    product: "vj-engine",
    schemaVersion: 1,
    version: "0.2.0",
  };
}

export function offlineEventSetStatus(): EventSetRuntimeStatus {
  const timestamp = new Date().toISOString();
  return {
    connection: {
      baseUrl: "https://shows.example.invalid",
      connected: false,
      deviceId: "qa-device",
      deviceName: "Performance Mac",
      error: "Verbindung getrennt",
      scopes: [],
      spotifyLiveEnabled: false,
    },
    current: {
      artist: "Nova Pulse",
      canonicalTrackId: "track-current",
      eventSetTrackId: "track-current",
      matchQuality: "exact",
      position: 4,
      source: "event-set",
      title: "Midnight City Lights",
    },
    error: "Verbindung getrennt",
    liveUpdatedAt: timestamp,
    next: {
      artist: "Echo District",
      canonicalTrackId: "track-next",
      eventSetTrackId: "track-next",
      matchQuality: "exact",
      position: 5,
      source: "event-set",
      title: "Golden Horizon",
    },
    preparation: null,
    remainingTrackMs: 174_000,
    sets: [
      {
        activeVersionId: "v1",
        contentHash: "qa",
        id: "set-1",
        latestVersionId: "v1",
        latestVersionNumber: 1,
        syncedAt: timestamp,
        title: "Sommernacht 2026",
        trackCount: 42,
      },
    ],
    staleVersion: false,
    state: {
      activeEventSetId: "set-1",
      activeVersionId: "v1",
      manualPosition: 4,
      mode: "manual",
    },
    updatedAt: timestamp,
  };
}

export function emptyTrackProviderStatus(): TrackProvidersStatus {
  return {
    activeSourceId: "spotify",
    curatorLive: null,
    filePlan: null,
    generatedAt: new Date().toISOString(),
    selectedSourceMode: "auto",
    songContexts: [],
    sources: [],
    spotifyDesktop: null,
    trackPlan: null,
    visualPlan: null,
  } as unknown as TrackProvidersStatus;
}
