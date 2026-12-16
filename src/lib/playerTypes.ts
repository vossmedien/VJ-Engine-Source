import type {
  SchedulerSettings,
  VisualSyncFrame,
  VisualSyncState,
} from "./scheduler";
import type {
  PartyModeName,
  RuntimeHardeningState,
  RuntimeWatchdog,
} from "./hardening";
import type { PlaybackHistoryState } from "./playbackHistory";
import type { LibraryTrackLink } from "./libraryTrackLinkTypes";

export type {
  SchedulerSettings,
  VisualEffectUniforms,
  VisualSyncFrame,
  VisualSyncState,
} from "./scheduler";

export type LayerKey = "A" | "B";

export type MediaClip = {
  id: string;
  title: string;
  src: string;
  durationSeconds: number;
  source: "local-demo" | "diagnostic" | "provider";
  providerId?: string;
  assetId?: string;
  folderId?: string;
  folderName?: string;
  createdAt?: string;
  updatedAt?: string;
  qualityScore?: number;
  tags?: string[];
  posterSrc?: string;
  thumbnailSrc?: string;
  segmentId?: string;
  segmentStartSeconds?: number;
  segmentEndSeconds?: number;
  segmentAnchor?: "scene" | "initial" | "fallback";
  segmentMotion?: number;
  segmentScore?: number;
  assetDurationSeconds?: number;
  bpm?: number;
  contextText?: string;
  trackIds?: string[];
  trackLabels?: string[];
  trackLinks?: LibraryTrackLink[];
  trackLinkRevision?: number;
};

export type LayerStatus = "empty" | "ready" | "error";

export type VideoLayerState = {
  key: LayerKey;
  clipId: string | null;
  status: LayerStatus;
  error: string | null;
};

export type TelemetryEvent = {
  id: string;
  level: "info" | "warn" | "error";
  message: string;
  at: string;
};

export type VisualStyle =
  | "techno"
  | "house"
  | "minimal"
  | "rave"
  | "abstract"
  | "dancer"
  | "equalizer"
  | "tunnel"
  | "laser"
  | "crowd";

export type ProviderToggle = {
  id: string;
  name: string;
  enabled: boolean;
};

export type LibraryStatus = {
  readyCount: number;
  duplicateCount: number;
  errorCount: number;
  networkRequired: boolean;
  discoveryStatus: "idle" | "running" | "error";
  activeSource: "demo" | "library";
};

export type SchedulerTrackContext = {
  id: string;
  trackId?: string;
  providerId?: "playlist-curator" | "spotify" | "manual-setlist" | "shazamkit";
  source?: "current" | "queue" | "setlist" | "recognized";
  position?: number;
  title: string;
  artist?: string;
  bpm?: number;
  genre?: string;
  durationMs?: number;
  progressMs?: number;
  isPlaying?: boolean;
  contextSummary?: string;
  lyricsSummary?: string;
  contextSource?:
    "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
  searchTerm?: string;
};

export type OperatorControls = {
  style: VisualStyle;
  energy: number;
  sensitivity: number;
  blackout: boolean;
  trackContext: SchedulerTrackContext | null;
  bannedClipIds: string[];
  providers: ProviderToggle[];
  libraryStatus: LibraryStatus;
};

export type PlayerState = {
  playlist: MediaClip[];
  selectedClipId: string | null;
  playing: boolean;
  outputOpen: boolean;
  outputDisplayId: number | null;
  crossfade: number;
  activeLayer: LayerKey;
  layers: Record<LayerKey, VideoLayerState>;
  visual: VisualSyncState;
  controls: OperatorControls;
  playbackHistory: PlaybackHistoryState;
  hardening: RuntimeHardeningState;
  logs: TelemetryEvent[];
};

export type PlayerCommand =
  | { type: "set-playing"; playing: boolean }
  | { type: "select-clip"; clipId: string }
  | { type: "assign-layer"; layer: LayerKey; clipId: string }
  | { type: "next" }
  | { type: "loop-limit-next" }
  | { type: "previous" }
  | { type: "set-crossfade"; value: number }
  | { type: "set-blackout"; enabled: boolean }
  | { type: "set-style"; style: VisualStyle }
  | { type: "set-energy"; value: number }
  | { type: "set-sensitivity"; value: number }
  | { type: "set-track-context"; context: SchedulerTrackContext | null }
  | { type: "play-clip"; clipId: string }
  | { type: "enqueue-clip"; clip: MediaClip }
  | { type: "play-library-clip"; clip: MediaClip }
  | { type: "queue-clip-next"; clip: MediaClip }
  | { type: "queue-clips-next"; clips: MediaClip[] }
  | { type: "remove-clip"; clipId: string }
  | { type: "remove-clips"; clipIds: string[] }
  | { type: "reorder-playlist"; clipId: string; beforeClipId: string | null }
  | { type: "set-provider-enabled"; providerId: string; enabled: boolean }
  | { type: "ban-current-clip" }
  | { type: "set-party-mode"; mode: PartyModeName; enabled: boolean }
  | {
      type: "update-hardening-runtime";
      health: RuntimeHardeningState["health"];
      watchdogs: RuntimeWatchdog[];
      remoteClients: number;
    }
  | {
      type: "mark-warmup-status";
      status: RuntimeHardeningState["warmup"]["status"];
      warmedClipIds: string[];
      targetClipCount: number;
      message: string;
    }
  | { type: "record-output-recovery"; reason: string }
  | {
      type: "replace-playlist";
      playlist: MediaClip[];
      libraryStatus: LibraryStatus;
    }
  | { type: "set-scheduler-settings"; settings: Partial<SchedulerSettings> }
  | {
      type: "scheduler-frame";
      frame: VisualSyncFrame;
      playbackRates: Record<LayerKey, number>;
      crossfadeMs: number;
      nextSwitchBeat: number | null;
      message: string;
    }
  | {
      type: "scheduler-switch";
      frame: VisualSyncFrame;
      playbackRates: Record<LayerKey, number>;
      crossfadeMs: number;
      beatIndex: number;
      nextSwitchBeat: number;
      reason: string;
    }
  | { type: "mark-layer-error"; layer: LayerKey; message: string }
  | { type: "mark-output-open"; open: boolean; displayId?: number | null };
