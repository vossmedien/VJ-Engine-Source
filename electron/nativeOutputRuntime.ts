import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { LayerKey, MediaClip, PlayerState } from "./playerState";

type NativeLayerSnapshot = {
  endSeconds: number;
  path: string;
  proxySha256: string;
  sourceFrameRate: number;
  sourceFrameRateMode: "cfr" | "unverified";
  startSeconds: number;
} | null;

export type NativeOutputSnapshot = {
  blackout: boolean;
  crossfade: number;
  layers: Record<LayerKey, NativeLayerSnapshot>;
  playing: boolean;
  transitionMs: number;
  type: "state";
};

export type NativeOutputPrepareCommand = {
  path: string | null;
  type: "prepare";
};

export type NativeOutputPrepareEvent = {
  event: "prepared" | "prepare-error";
  message?: string;
  path?: string;
};

type NativeOutputRuntimeOptions = {
  enabled?: boolean;
  helperPaths: string[];
  resolveMediaPath: (assetId: string) => string | null;
  statusPath?: () => string;
};

type NativeOutputOpenHandlers = {
  onCloseRequest: () => void;
  onExit: (detail: { code: number | null; expected: boolean }) => void;
};

export type NativeOutputCadenceEvent = {
  decoderPhase?: string;
  decodedFrameAvailabilityFps?: number;
  decodedFramesAvailable?: number;
  displayCallbackFps?: number;
  displayCallbacks?: number;
  elapsedSeconds?: number;
  fps?: number;
  fpsSemantics?: string;
  frameProbeEnabled?: boolean;
  frames?: number;
  layer: LayerKey;
  measurement?: string;
  mediaTimeAdvanceSeconds?: number;
  networkAccessLogDroppedFrames?: number;
  networkAccessLogDroppedFramesMeasured?: boolean;
  playing?: boolean;
  playbackProgressRatio?: number;
  proxySha256?: string;
  stalls?: number;
  sourceFrameRate?: number;
  sourceFrameRateMode?: string;
  videoOutputPtsIntervalsMeasured?: number;
  videoOutputPtsGapSemantics?: string;
  videoOutputPtsGapMeasurementValid?: boolean;
  videoOutputFramesAvailable?: number;
  videoOutputCfrFramesSkipped?: number;
};

export class NativeOutputRuntime {
  private child: ChildProcessWithoutNullStreams | null = null;
  private closing = false;
  private eventBuffer = "";
  private handlers: NativeOutputOpenHandlers | null = null;
  private lastSignature = "";
  private preparedAssetId: string | null = null;

  constructor(private readonly options: NativeOutputRuntimeOptions) {}

  isAvailable(): boolean {
    return Boolean(this.helperPath());
  }

  isOpen(): boolean {
    return Boolean(this.child && this.child.exitCode === null);
  }

  open(
    displayId: number,
    state: PlayerState,
    handlers: NativeOutputOpenHandlers,
  ): boolean {
    if (this.isOpen()) {
      this.handlers = handlers;
      this.update(state);
      return true;
    }

    const helperPath = this.helperPath();
    const snapshot = buildNativeOutputSnapshot(
      state,
      this.options.resolveMediaPath,
    );
    if (!helperPath || !hasPlayableVisibleLayer(snapshot)) {
      return false;
    }

    this.closing = false;
    this.eventBuffer = "";
    this.handlers = handlers;
    this.lastSignature = "";
    const child = spawn(
      helperPath,
      ["--display-id", String(displayId), "--fullscreen"],
      {
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    this.child = child;
    this.writeStatus({ layers: {}, pid: child.pid, running: true });
    child.stdout.on("data", (chunk) => this.consumeEvents(chunk.toString()));
    child.stderr.on("data", (chunk) => {
      const message = chunk.toString().trim();
      if (message) console.error(`[native-output] ${message}`);
    });
    child.on("error", (error) => {
      console.error("[native-output] helper failed", error);
    });
    child.on("close", (code) => {
      if (this.child !== child) return;
      const expected = this.closing;
      const exitHandlers = this.handlers;
      this.child = null;
      this.closing = false;
      this.handlers = null;
      this.lastSignature = "";
      this.writeStatus({ layers: {}, pid: child.pid, running: false });
      exitHandlers?.onExit({ code, expected });
    });
    this.update(state);
    this.writePrepareCommand();
    return true;
  }

  update(state: PlayerState): void {
    if (!this.child || this.child.exitCode !== null) return;
    const snapshot = buildNativeOutputSnapshot(
      state,
      this.options.resolveMediaPath,
    );
    const signature = JSON.stringify(snapshot);
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.write(snapshot);
  }

  prepareAsset(assetId: string | null): void {
    if (assetId === this.preparedAssetId) return;
    this.preparedAssetId = assetId;
    this.writePrepareCommand();
  }

  close(): void {
    const child = this.child;
    if (!child) return;
    this.closing = true;
    this.write({ type: "close" });
    const pid = child.pid;
    const timer = setTimeout(() => terminateProcessTree(pid), 1_000);
    timer.unref();
  }

  private consumeEvents(chunk: string): void {
    this.eventBuffer += chunk;
    const lines = this.eventBuffer.split("\n");
    this.eventBuffer = lines.pop() ?? "";

    for (const line of lines) {
      try {
        const event = JSON.parse(line) as {
          event?: string;
          count?: number;
          decoderPhase?: string;
          decodedFrameAvailabilityFps?: number;
          decodedFramesAvailable?: number;
          displayCallbackFps?: number;
          displayCallbacks?: number;
          elapsedSeconds?: number;
          fps?: number;
          fpsSemantics?: string;
          frameProbeEnabled?: boolean;
          frames?: number;
          layer?: LayerKey;
          measurement?: string;
          mediaTimeAdvanceSeconds?: number;
          message?: string;
          networkAccessLogDroppedFrames?: number;
          networkAccessLogDroppedFramesMeasured?: boolean;
          path?: string;
          phase?: string;
          playing?: boolean;
          playbackProgressRatio?: number;
          proxySha256?: string;
          stalls?: number;
          sourceFrameRate?: number;
          sourceFrameRateMode?: string;
          videoOutputPtsIntervalsMeasured?: number;
          videoOutputPtsGapSemantics?: string;
          videoOutputPtsGapMeasurementValid?: boolean;
          videoOutputFramesAvailable?: number;
          videoOutputCfrFramesSkipped?: number;
        };
        if (event.event === "close-request") {
          this.handlers?.onCloseRequest();
        } else if (event.event === "error") {
          console.error(`[native-output] ${event.message ?? "unknown error"}`);
        } else if (
          event.event === "prepared" ||
          event.event === "prepare-error"
        ) {
          const prepareStatus = nativePreparedStatus({
            event: event.event,
            message: event.message,
            path: event.path,
          });
          if (prepareStatus.prepareError) {
            console.error(
              `[native-output] metadata warmup failed: ${prepareStatus.prepareError}`,
            );
          }
          this.mergeStatus(prepareStatus);
        } else if (event.event === "decoder-state") {
          this.mergeDecoderStatus(event.count, event.phase);
        } else if (event.event === "cadence" && event.layer) {
          this.writeCadence({ ...event, layer: event.layer });
        }
      } catch {
        // Ignore non-protocol diagnostics from native frameworks.
      }
    }
  }

  private helperPath(): string | null {
    if (this.options.enabled === false) return null;
    return (
      this.options.helperPaths
        .map((candidate) => path.resolve(candidate))
        .find((candidate) => isExecutable(candidate)) ?? null
    );
  }

  private write(payload: object): void {
    if (!this.child?.stdin.writable) return;
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private writePrepareCommand(): void {
    if (!this.isOpen()) return;
    this.write(
      buildNativePrepareCommand(
        this.preparedAssetId,
        this.options.resolveMediaPath,
      ),
    );
  }

  private writeCadence(event: NativeOutputCadenceEvent): void {
    const statusPath = this.options.statusPath?.();
    if (!statusPath) return;
    const current = this.readStatus(statusPath);
    const layers =
      current.layers && typeof current.layers === "object"
        ? (current.layers as Record<string, unknown>)
        : {};
    layers[event.layer] = buildNativeCadenceLayerStatus(
      event,
      current.decoderPhase,
    );
    this.writeStatus({
      ...current,
      layers,
      pid: this.child?.pid,
      running: this.isOpen(),
    });
  }

  private mergeStatus(status: Record<string, unknown>): void {
    const statusPath = this.options.statusPath?.();
    if (!statusPath) return;
    this.writeStatus({
      ...this.readStatus(statusPath),
      ...status,
      pid: this.child?.pid,
      running: this.isOpen(),
    });
  }

  private mergeDecoderStatus(countValue: unknown, phase: unknown): void {
    const statusPath = this.options.statusPath?.();
    if (!statusPath) return;
    const current = this.readStatus(statusPath);
    const count = Math.max(0, Math.min(2, Math.floor(Number(countValue) || 0)));
    const previousMaximum = Math.max(0, Number(current.maxDecoderCount) || 0);
    this.writeStatus({
      ...current,
      decoderCount: count,
      decoderPhase: typeof phase === "string" ? phase : "unknown",
      maxDecoderCount: Math.max(previousMaximum, count),
      pid: this.child?.pid,
      running: this.isOpen(),
    });
  }

  private readStatus(statusPath: string): Record<string, unknown> {
    try {
      return JSON.parse(fs.readFileSync(statusPath, "utf8"));
    } catch {
      return {};
    }
  }

  private writeStatus(status: Record<string, unknown>): void {
    const statusPath = this.options.statusPath?.();
    if (!statusPath) return;
    try {
      fs.mkdirSync(path.dirname(statusPath), { recursive: true });
      fs.writeFileSync(
        statusPath,
        `${JSON.stringify({
          engine: "avfoundation",
          ...status,
          updatedAt: new Date().toISOString(),
        })}\n`,
        { mode: 0o600 },
      );
    } catch (error) {
      console.error("[native-output] could not write status", error);
    }
  }
}

export function buildNativeCadenceLayerStatus(
  event: NativeOutputCadenceEvent,
  decoderPhase: unknown,
  cadenceUpdatedAt = new Date().toISOString(),
): Record<string, unknown> {
  return {
    cadenceUpdatedAt,
    decodedFrameAvailabilityFps: event.decodedFrameAvailabilityFps ?? -1,
    decodedFramesAvailable: event.decodedFramesAvailable ?? -1,
    decoderPhase:
      typeof event.decoderPhase === "string"
        ? event.decoderPhase
        : typeof decoderPhase === "string"
          ? decoderPhase
          : "unknown",
    displayCallbackFps: event.displayCallbackFps ?? event.fps ?? 0,
    displayCallbacks: event.displayCallbacks ?? event.frames ?? 0,
    elapsedSeconds: event.elapsedSeconds ?? 0,
    fps: event.fps ?? 0,
    fpsSemantics: event.fpsSemantics ?? "display-callback-cadence",
    frameProbeEnabled: Boolean(event.frameProbeEnabled),
    frames: event.frames ?? 0,
    measurement: event.measurement ?? "unknown",
    mediaTimeAdvanceSeconds: event.mediaTimeAdvanceSeconds ?? 0,
    networkAccessLogDroppedFrames: event.networkAccessLogDroppedFrames ?? -1,
    networkAccessLogDroppedFramesMeasured: Boolean(
      event.networkAccessLogDroppedFramesMeasured,
    ),
    playing: Boolean(event.playing),
    playbackProgressRatio: event.playbackProgressRatio ?? 0,
    proxySha256: event.proxySha256 ?? "",
    stalls: event.stalls ?? -1,
    sourceFrameRate: event.sourceFrameRate ?? 0,
    sourceFrameRateMode: event.sourceFrameRateMode ?? "unverified",
    videoOutputPtsIntervalsMeasured:
      event.videoOutputPtsIntervalsMeasured ?? -1,
    videoOutputPtsGapSemantics:
      event.videoOutputPtsGapSemantics ?? "unavailable",
    videoOutputPtsGapMeasurementValid: Boolean(
      event.videoOutputPtsGapMeasurementValid,
    ),
    videoOutputFramesAvailable: event.videoOutputFramesAvailable ?? -1,
    videoOutputCfrFramesSkipped: event.videoOutputCfrFramesSkipped ?? -1,
  };
}

export function buildNativePrepareCommand(
  assetId: string | null,
  resolveMediaPath: (assetId: string) => string | null,
): NativeOutputPrepareCommand {
  return {
    path: assetId ? resolveMediaPath(assetId) : null,
    type: "prepare",
  };
}

export function nativePreparedStatus(
  event: NativeOutputPrepareEvent,
): Record<string, unknown> {
  const prepared = event.event === "prepared" && Boolean(event.path);
  return {
    metadataWarmupReady: prepared,
    ...(event.event === "prepare-error"
      ? { prepareError: event.message || "unknown metadata warmup error" }
      : { prepareError: null }),
  };
}

export function buildNativeOutputSnapshot(
  state: PlayerState,
  resolveMediaPath: (assetId: string) => string | null,
): NativeOutputSnapshot {
  return {
    blackout: state.controls.blackout,
    crossfade: clamp(state.crossfade, 0, 1),
    layers: {
      A: nativeLayerSnapshot(state, "A", resolveMediaPath),
      B: nativeLayerSnapshot(state, "B", resolveMediaPath),
    },
    playing: state.playing,
    transitionMs: clamp(state.visual.crossfadeMs, 0, 8_000),
    type: "state",
  };
}

export function nativeOutputEnabledByDefault({
  environment = process.env,
  platform = process.platform,
  systemVersion,
}: {
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  systemVersion: string;
}): boolean {
  if (environment.VJ_ENGINE_NATIVE_OUTPUT === "0") return false;
  if (environment.VJ_ENGINE_NATIVE_OUTPUT === "1") return platform === "darwin";
  if (environment.VJ_ENGINE_SMOKE === "1") return false;

  const majorVersion = Number.parseInt(systemVersion.split(".")[0] ?? "", 10);
  return (
    platform === "darwin" && Number.isFinite(majorVersion) && majorVersion >= 26
  );
}

function nativeLayerSnapshot(
  state: PlayerState,
  layer: LayerKey,
  resolveMediaPath: (assetId: string) => string | null,
): NativeLayerSnapshot {
  const clipId = state.layers[layer].clipId;
  const clip = state.playlist.find((candidate) => candidate.id === clipId);
  if (!clip) return null;

  const mediaPath = resolveClipPath(clip, resolveMediaPath);
  if (!mediaPath) return null;
  const startSeconds = clamp(clip.segmentStartSeconds ?? 0, 0, 86_400);
  const endSeconds = Math.max(
    startSeconds + 0.25,
    clamp(
      clip.segmentEndSeconds ?? startSeconds + clip.durationSeconds,
      0,
      86_400,
    ),
  );
  const proxySha256 =
    typeof clip.proxySha256 === "string" &&
    /^[a-f0-9]{64}$/.test(clip.proxySha256)
      ? clip.proxySha256
      : "";
  const verifiedCfr =
    clip.proxyFrameRateMode === "cfr" &&
    proxySha256.length === 64 &&
    Number(clip.fps) > 0;

  return {
    endSeconds,
    path: mediaPath,
    proxySha256: verifiedCfr ? proxySha256 : "",
    sourceFrameRate: clamp(clip.fps ?? 0, 0, 60),
    sourceFrameRateMode: verifiedCfr ? "cfr" : "unverified",
    startSeconds,
  };
}

function resolveClipPath(
  clip: MediaClip,
  resolveMediaPath: (assetId: string) => string | null,
): string | null {
  if (clip.assetId) return resolveMediaPath(clip.assetId);
  if (clip.src.startsWith("file://")) {
    try {
      return decodeURIComponent(new URL(clip.src).pathname);
    } catch {
      return null;
    }
  }
  return path.isAbsolute(clip.src) && fs.existsSync(clip.src) ? clip.src : null;
}

function hasPlayableVisibleLayer(snapshot: NativeOutputSnapshot): boolean {
  return snapshot.crossfade < 0.999
    ? Boolean(snapshot.layers.A)
    : Boolean(snapshot.layers.B);
}

function isExecutable(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function terminateProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Process already exited.
    }
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, value))
    : minimum;
}
