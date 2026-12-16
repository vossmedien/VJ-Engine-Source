import type { AiReferenceImageStatus } from "./aiReferenceImages";
import type {
  TrackProviderId,
  TrackTimelineSource,
} from "./trackSourceContracts";
import type {
  EventModePresetId,
  EventModePromptPlan,
} from "./eventModePrompts";

export type AiVideoJobRequest = {
  prompt?: string;
  model?: string;
  seconds?: number;
  aspectRatio?: "16:9" | "9:16";
  confirmedCost?: boolean;
  referenceImageConsentConfirmed?: boolean;
  mock?: boolean;
  playNext?: boolean;
  source?: AiVideoJobSource;
  eventRunId?: string;
  presetId?: EventModePresetId;
  presetLabel?: string;
  title?: string;
  trackContext?: AiVideoTrackContext;
  referenceImageIds?: unknown;
};

export type AiVideoJobSource = "manual" | "event-mode";

export type AiVideoTrackContext = {
  trackId?: string;
  providerId?: TrackProviderId;
  source?: TrackTimelineSource;
  position?: number;
  title?: string;
  artist?: string;
  genre?: string;
  bpm?: number;
  durationMs?: number;
  progressMs?: number;
  isPlaying?: boolean;
  contextSummary?: string;
  lyricsSummary?: string;
  contextSource?:
    "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
};

export type EventModeRunRequest = {
  presetIds?: unknown;
  targetCount?: number;
  seconds?: number;
  mock?: boolean;
  confirmedCost?: boolean;
  referenceImageConsentConfirmed?: boolean;
  playNext?: boolean;
  note?: string;
  notes?: unknown;
  trackContext?: unknown;
};

export type EventModeRunStatus = {
  id: string;
  status: "queued" | "running" | "completed" | "error" | "cancelled";
  presetIds: EventModePresetId[];
  prompts: EventModePromptPlan[];
  jobIds: string[];
  assetIds?: string[];
  trackContext: AiVideoTrackContext;
  seconds: number;
  mock: boolean;
  estimatedCostUsd: number;
  createdAt: string;
  completedAt?: string;
  error?: string;
};

export type AiVideoJobStatus = {
  id: string;
  providerId: "ai-google";
  status: "queued" | "running" | "completed" | "error" | "cancelled";
  source: AiVideoJobSource;
  prompt: string;
  model: string;
  seconds: number;
  aspectRatio: "16:9" | "9:16";
  estimatedCostUsd: number;
  mock: boolean;
  playNext: boolean;
  eventRunId?: string;
  presetId?: EventModePresetId;
  presetLabel?: string;
  title?: string;
  trackContext?: AiVideoTrackContext;
  referenceImageIds?: string[];
  referenceImageConsentConfirmed?: boolean;
  referenceImages?: AiReferenceImageStatus[];
  createdAt: string;
  completedAt?: string;
  assetId?: string;
  error?: string;
};

export type { EventModePresetId } from "./eventModePrompts";
