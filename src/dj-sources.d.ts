type TrackTimelineItem = {
  id: string;
  providerId:
    | "playlist-curator"
    | "spotify"
    | "manual-setlist"
    | "shazamkit"
    | "traktor"
    | "virtualdj"
    | "serato"
    | "rekordbox"
    | "engine-dj"
    | "djay"
    | "mixxx"
    | "ableton-live"
    | "alphatheta-link"
    | "stagelinq"
    | "generic-osc"
    | "generic-websocket"
    | "generic-file";
  source:
    | "current"
    | "queue"
    | "setlist"
    | "recognized"
    | "loaded-deck"
    | "history"
    | "plan";
  title: string;
  artists: string[];
  artistIds?: string[];
  album?: string;
  canonicalKey?: string;
  durationMs?: number;
  progressMs?: number;
  isPlaying?: boolean;
  bpm?: number;
  bpmSource?: "beatclock-live" | "beatclock-session-estimate";
  genre?: string;
  isrc?: string;
  localFileFingerprint?: string;
  musicalKey?: string;
  providerTrackId?: string;
  remix?: string;
  sourceText?: string;
  uri?: string;
  externalUrl?: string;
  confidence?: number;
  deck?: number;
  fader?: number;
  isOnAir?: boolean;
  plannedStartAt?: string;
  lyricsSummary?: string;
  contextSource?:
    "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
};

type TrackProvidersStatus = {
  selection?: {
    mode: "auto" | "manual";
    selectedSourceId: string | null;
    authoritativeSourceId: string | null;
    reason:
      | "manual"
      | "single-live-source"
      | "single-running-source"
      | "single-available-dj-source"
      | "single-plan-source"
      | "hysteresis-retained"
      | "confirmed-switch"
      | "none";
  };
  playbackSources?: Array<{
    id: string;
    name: string;
    kind: "desktop-player" | "dj-software" | "network-player";
    available: boolean;
    connected: boolean;
    running: boolean;
    capabilities: {
      currentTrack: boolean;
      upcomingTracks: boolean;
      loadedDecks?: boolean;
      beatClock?: boolean;
    };
    confidence?: number;
    clock?: {
      bpm: number;
      confidence: number;
      phase?: number;
      running?: boolean;
      source: string;
      updatedAt: string;
    };
    health?: "ready" | "idle" | "needs-setup" | "offline" | "error";
    setupHint?: string;
    dataPath?: string;
    selected?: boolean;
    authoritative?: boolean;
    currentTrack: TrackTimelineItem | null;
    loadedTracks?: TrackTimelineItem[];
    upcomingTracks: TrackTimelineItem[];
    updatedAt?: string;
    observability?: {
      activeRequested: boolean;
      consecutiveFailures: number;
      eventAgeMs?: number;
      lastFailureAt?: string;
      lastSuccessAt?: string;
      lifecycle: "inactive" | "listening" | "backoff" | "error";
      pollLatencyMs: number;
      retryAt?: string;
    };
    error?: string;
  }>;
  manualSetlist: {
    id: "manual-setlist";
    activeIndex: number | null;
    activeTrack: TrackTimelineItem | null;
    configured: boolean;
    count: number;
    sourceLabel: string;
    tracks: TrackTimelineItem[];
    updatedAt?: string;
  };
  songContexts: Array<{
    id: string;
    trackId: string;
    canonicalKey?: string;
    providerId: TrackTimelineItem["providerId"];
    source: TrackTimelineItem["source"];
    position: number;
    title: string;
    artist: string;
    genre?: string;
    isrc?: string;
    localFileFingerprint?: string;
    musicalKey?: string;
    providerTrackId?: string;
    remix?: string;
    bpm?: number;
    durationMs?: number;
    progressMs?: number;
    isPlaying?: boolean;
    contextSource:
      "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
    contextSummary: string;
    lyricsSummary: string;
    searchTerm: string;
    summary: string;
  }>;
  visualPlan?: {
    entries: Array<{
      candidateClipIds: string[];
      contextId: string;
      horizon: "now" | "next" | "later";
      reason:
        | "manual-link"
        | "automatic-link"
        | "semantic"
        | "quality-fallback"
        | "missing";
      selectedAssetId?: string;
      selectedClipId?: string;
      status: "ready" | "fallback" | "missing";
      trackId: string;
    }>;
    generatedAt: string;
    missingTracks: number;
    readyTracks: number;
    recentWindow: 24;
    totalTracks: number;
    warmAssetId?: string;
    warmClipId?: string;
    warmTrackId?: string;
  };
  curatorLive: {
    id: "playlist-curator";
    connected: boolean;
    enabled: boolean;
    currentTrack: TrackTimelineItem | null;
    upcomingTracks: TrackTimelineItem[];
    updatedAt?: string;
    error?: string;
  };
  shazamkitRecognizedTrack?: TrackTimelineItem | null;
  shazamkit: {
    id: "shazamkit";
    appServiceConfigured: boolean;
    appServiceStatusSource?: "env" | "runtime" | "unknown";
    appServiceStatus?: "configured" | "not-configured" | "unknown";
    available: boolean;
    canAttemptRecognition?: boolean;
    bundleId: string;
    configured: boolean;
    helperInstalled: boolean;
    mode: "native-helper" | "missing-helper" | "unsupported-platform";
    note: string;
    requiredAppService: "ShazamKit";
  };
};

type TrackPlanMutationResult =
  | {
      ok: true;
      imported?: number;
      skipped?: number;
      fileName?: string;
      format?: "csv" | "m3u" | "nml" | "pls" | "rekordbox-xml" | "text";
      sourceLabel?: string;
      status: TrackProvidersStatus["manualSetlist"];
    }
  | { ok: false; canceled?: boolean; error?: string };
