import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { auditAiVideoAssetQuality } from "./aiVideoQualityGate";
import type {
  AiVideoJobStatus,
  AiVideoTrackContext,
  EventModePresetId,
} from "./aiVideoJobContracts";
import {
  DEFAULT_EVENT_PRESETS,
  isEventPresetId,
  type EventModeNote,
} from "./eventModePrompts";
import type {
  AiReferenceImageFile,
  AiReferenceImageStatus,
} from "./aiReferenceImages";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";
import { workerFailureMessage } from "./workerFailure";

const EVENT_TARGET_MIN = 1;
const EVENT_TARGET_MAX = 6;

export async function auditAiVideoJobQuality(options: {
  assetId: string;
  job: AiVideoJobStatus;
  runtimeRoot: string;
  signal: AbortSignal;
  worker: WorkerRunner;
}): Promise<void> {
  if (options.job.mock) return;
  await auditAiVideoAssetQuality({
    assetId: options.assetId,
    runtimeRoot: options.runtimeRoot,
    signal: options.signal,
    worker: options.worker,
  });
}

export function parseWorkerJson<T>(result: WorkerRunResult): T {
  if (result.code !== 0) throw new Error(workerFailureMessage(result));
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new Error("Worker did not return valid JSON.");
  }
}

export function publicReferenceImage(
  image: AiReferenceImageFile,
): AiReferenceImageStatus {
  return {
    id: image.id,
    name: image.name,
    mimeType: image.mimeType,
    sizeBytes: image.sizeBytes,
    src: image.src,
    createdAt: image.createdAt,
  };
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("AI video job cancelled.");
}

export async function renderMockVideo(
  runtimeRoot: string,
  job: AiVideoJobStatus,
  signal: AbortSignal,
): Promise<string> {
  const outputPath = path.join(
    runtimeRoot,
    "inbox",
    "ai-google",
    job.id,
    "generated.mp4",
  );
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await runFfmpeg(
    [
      "-hide_banner",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=1280x720:rate=30:duration=${job.seconds}`,
      "-vf",
      mockVideoFilter(job),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    signal,
  );
  return outputPath;
}

export function cleanPrompt(prompt: string | undefined): string {
  const value = String(prompt ?? "").trim();
  return (
    value.slice(0, 1400) ||
    "Music-driven live-action visual scene with continuous motion."
  );
}

export function titleFromPrompt(prompt: string): string {
  const titleSource = prompt
    .split(/\b(?:Style|Lighting|Camera|Live music context):/u)[0]
    .trim();
  const normalized = (titleSource || prompt).replace(/\s+/g, " ").trim();
  return `AI ${normalized.replace(/[.!?]+$/g, "")}`.slice(0, 140);
}

export function cleanOptionalText(
  value: unknown,
  maxLength: number,
): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, maxLength) : undefined;
}

export function normalizeNotes(value: unknown): EventModeNote[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(normalizeEventModeNote)
    .filter((note): note is EventModeNote => Boolean(note))
    .slice(0, EVENT_TARGET_MAX);
}

export function clampSeconds(seconds: number | undefined): number {
  const candidate = Number(seconds);
  return Number.isFinite(candidate)
    ? Math.min(10, Math.max(3, Math.round(candidate)))
    : 8;
}

export function roundUsd(value: number): number {
  return Number(value.toFixed(2));
}

export function clampTargetCount(value: number | undefined): number {
  const candidate = Number(value);
  if (!Number.isFinite(candidate)) return 3;
  return Math.min(
    EVENT_TARGET_MAX,
    Math.max(EVENT_TARGET_MIN, Math.round(candidate)),
  );
}

export function normalizePresetIds(value: unknown): EventModePresetId[] {
  const requested = Array.isArray(value) ? value : DEFAULT_EVENT_PRESETS;
  const ids = requested.filter(isEventPresetId);
  return ids.length ? [...new Set(ids)] : DEFAULT_EVENT_PRESETS;
}

export function normalizeTrackContext(value: unknown): AiVideoTrackContext {
  const record = value && typeof value === "object" ? value : {};
  const bpm = Number((record as { bpm?: unknown }).bpm);
  const position = Number((record as { position?: unknown }).position);
  const durationMs = Number((record as { durationMs?: unknown }).durationMs);
  const progressMs = Number((record as { progressMs?: unknown }).progressMs);
  return {
    title: cleanOptionalText((record as { title?: unknown }).title, 120),
    trackId: cleanOptionalText((record as { trackId?: unknown }).trackId, 120),
    providerId: normalizeTrackProviderId(
      (record as { providerId?: unknown }).providerId,
    ),
    source: normalizeTrackSource((record as { source?: unknown }).source),
    position:
      Number.isFinite(position) && position >= 0
        ? Math.round(position)
        : undefined,
    artist: cleanOptionalText((record as { artist?: unknown }).artist, 120),
    genre: cleanOptionalText((record as { genre?: unknown }).genre, 80),
    bpm: Number.isFinite(bpm) && bpm > 0 ? Math.round(bpm) : undefined,
    durationMs:
      Number.isFinite(durationMs) && durationMs > 0
        ? Math.round(durationMs)
        : undefined,
    progressMs:
      Number.isFinite(progressMs) && progressMs >= 0
        ? Math.round(progressMs)
        : undefined,
    isPlaying:
      typeof (record as { isPlaying?: unknown }).isPlaying === "boolean"
        ? (record as { isPlaying: boolean }).isPlaying
        : undefined,
    contextSummary: cleanOptionalText(
      (record as { contextSummary?: unknown }).contextSummary,
      520,
    ),
    lyricsSummary: cleanOptionalText(
      (record as { lyricsSummary?: unknown }).lyricsSummary,
      520,
    ),
    contextSource: normalizeContextSource(
      (record as { contextSource?: unknown }).contextSource,
    ),
  };
}

export function sourceMetadataForJob(
  job: AiVideoJobStatus,
): Record<string, unknown> {
  const trackId = job.trackContext?.trackId;
  return {
    title: job.title ?? "AI Generated Clip",
    prompt: job.prompt,
    model: job.model,
    source: job.source,
    event_run_id: job.eventRunId,
    preset_id: job.presetId,
    preset_label: job.presetLabel,
    reference_image_consent_confirmed: job.referenceImageIds?.length
      ? job.referenceImageConsentConfirmed === true
      : undefined,
    reference_image_ids: job.referenceImageIds ?? [],
    reference_images: (job.referenceImages ?? []).map((image) => ({
      id: image.id,
      mime_type: image.mimeType,
      name: image.name,
      size_bytes: image.sizeBytes,
    })),
    track_context: job.trackContext,
    track_links: trackId
      ? [
          {
            canonicalTrackId: trackId,
            trackIds: [trackId],
            ...job.trackContext,
            source: job.source,
            matchScore: 100,
          },
        ]
      : [],
  };
}

function normalizeEventModeNote(value: unknown): EventModeNote | null {
  if (typeof value === "string") {
    const text = cleanOptionalText(value, 320);
    return text ? { text, referenceImageIds: [] } : null;
  }
  const record =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (!record) return null;
  const text =
    cleanOptionalText(record.note, 320) ??
    cleanOptionalText(record.text, 320) ??
    cleanOptionalText(record.motif, 320);
  return text
    ? {
        text,
        referenceImageIds: normalizeReferenceImageIds(record.referenceImageIds),
      }
    : null;
}

function normalizeReferenceImageIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((item) => cleanOptionalText(item, 96))
        .filter((item): item is string => Boolean(item)),
    ),
  ].slice(0, 3);
}

function normalizeTrackProviderId(
  value: unknown,
): AiVideoTrackContext["providerId"] {
  return typeof value === "string" &&
    [
      "playlist-curator",
      "spotify",
      "manual-setlist",
      "shazamkit",
      "traktor",
      "virtualdj",
      "serato",
      "rekordbox",
      "engine-dj",
      "djay",
      "mixxx",
      "ableton-live",
      "alphatheta-link",
      "stagelinq",
      "generic-osc",
    ].includes(value)
    ? (value as AiVideoTrackContext["providerId"])
    : undefined;
}

function normalizeTrackSource(value: unknown): AiVideoTrackContext["source"] {
  return typeof value === "string" &&
    [
      "current",
      "queue",
      "setlist",
      "recognized",
      "loaded-deck",
      "history",
      "plan",
    ].includes(value)
    ? (value as AiVideoTrackContext["source"])
    : undefined;
}

function normalizeContextSource(
  value: unknown,
): AiVideoTrackContext["contextSource"] {
  return value === "manual-summary" ||
    value === "lyrics-summary" ||
    value === "web-summary" ||
    value === "metadata" ||
    value === "live"
    ? value
    : undefined;
}

function mockVideoFilter(job: AiVideoJobStatus): string {
  return [
    `hue=H=${mockHueDegrees(job)}:s=1.4`,
    ...mockFingerprintBoxes(job),
  ].join(",");
}

function mockHueDegrees(job: AiVideoJobStatus): number {
  return mockVisualDigest(job).readUInt16BE(0) % 360;
}

function mockFingerprintBoxes(job: AiVideoJobStatus): string[] {
  const digest = mockVisualDigest(job);
  return Array.from({ length: 64 }, (_, cell) => {
    const byte = digest[Math.floor(cell / 8)] ?? 0;
    const bit = (byte >> (cell % 8)) & 1;
    const x = (cell % 8) * 160;
    const y = Math.floor(cell / 8) * 90;
    const color = bit ? "white@0.72" : "black@0.72";
    return `drawbox=x=${x}:y=${y}:w=160:h=90:color=${color}:t=fill`;
  });
}

function mockVisualDigest(job: AiVideoJobStatus): Buffer {
  return crypto
    .createHash("sha256")
    .update(
      [
        job.id,
        job.title ?? "",
        job.trackContext?.trackId ?? "",
        job.trackContext?.title ?? "",
        ...(job.referenceImageIds ?? []),
        job.prompt,
      ].join("\n"),
    )
    .digest();
}

function runFfmpeg(args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("AI video job cancelled."));
    const child = spawn(
      process.env.VJ_ENGINE_FFMPEG || "/opt/homebrew/bin/ffmpeg",
      args,
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    const stderr: Buffer[] = [];
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => {
      child.kill("SIGTERM");
      finish(new Error("AI video job cancelled."));
    };
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      finish(
        code === 0
          ? undefined
          : new Error(Buffer.concat(stderr).toString("utf8").slice(0, 800)),
      );
    });
  });
}
