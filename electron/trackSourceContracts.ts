import type { EventSetRuntimeStatus } from "./eventSetApplicationContracts";

export type TrackTimelineItem = {
  id: string;
  providerId:
    | "playlist-curator"
    | "spotify"
    | "manual-setlist"
    | "shazamkit"
    | DjSourceId;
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

export type TrackProviderId = TrackTimelineItem["providerId"];
export type TrackTimelineSource = TrackTimelineItem["source"];

export type DjSourceId =
  | "file-import"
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

export type TrackSourceSelectionMode = "auto" | "manual";

export type DjSourceHealth =
  "ready" | "idle" | "needs-setup" | "offline" | "error";

export type CuratorLiveSourceStatus = {
  id: "playlist-curator";
  connected: boolean;
  enabled: boolean;
  currentTrack: TrackTimelineItem | null;
  upcomingTracks: TrackTimelineItem[];
  updatedAt?: string;
  error?: string;
};

export type PlaybackTrackSourceStatus = {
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
  health?: DjSourceHealth;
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
};

export type PlaybackTrackSource = {
  readonly id?: string;
  dispose?(): Promise<void> | void;
  setActive?(active: boolean): Promise<void> | void;
  status(): Promise<PlaybackTrackSourceStatus>;
};

export type ManualSetlistStatus = {
  id: "manual-setlist";
  activeIndex: number | null;
  activeTrack: TrackTimelineItem | null;
  configured: boolean;
  count: number;
  sourceLabel: string;
  tracks: TrackTimelineItem[];
  updatedAt?: string;
};

export type ShazamKitProviderStatus = {
  id: "shazamkit";
  appServiceConfigured: boolean;
  appServiceStatusSource: "env" | "runtime" | "unknown";
  appServiceStatus: "configured" | "not-configured" | "unknown";
  available: boolean;
  canAttemptRecognition: boolean;
  bundleId: string;
  configured: boolean;
  helperInstalled: boolean;
  mode: "native-helper" | "missing-helper" | "unsupported-platform";
  note: string;
  requiredAppService: "ShazamKit";
};

export type TrackSongContext = {
  id: string;
  trackId: string;
  canonicalKey?: string;
  providerId: TrackTimelineItem["providerId"];
  source: TrackTimelineItem["source"];
  position: number;
  title: string;
  artist: string;
  album?: string;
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
  lyricsProvider?: "lrclib";
  searchTerm: string;
  summary: string;
};

export type TrackVisualPlanEntry = {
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
};

export type TrackVisualPlanStatus = {
  entries: TrackVisualPlanEntry[];
  generatedAt: string;
  missingTracks: number;
  readyTracks: number;
  recentWindow: 24;
  totalTracks: number;
  warmAssetId?: string;
  warmClipId?: string;
  warmTrackId?: string;
};

export type TrackSourcesStatus = {
  selection?: {
    mode: TrackSourceSelectionMode;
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
  curatorLive: CuratorLiveSourceStatus;
  manualSetlist: ManualSetlistStatus;
  playbackSources?: PlaybackTrackSourceStatus[];
  songContexts: TrackSongContext[];
  visualPlan?: TrackVisualPlanStatus;
  shazamkit: ShazamKitProviderStatus;
  shazamkitRecognizedTrack?: TrackTimelineItem | null;
};

export type EventSetStatusSource = () => EventSetRuntimeStatus;

export type ShazamTrackRecognitionResult =
  | { ok: true; track: TrackTimelineItem }
  | { ok: false; error: string; status: ShazamKitProviderStatus };
