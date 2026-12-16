import {
  appendRuntimeLog,
  inspectPartyHardening,
  pendingCacheScan,
  scanDirectoryIncrementally,
  type CacheScanSnapshot,
  type LogRotationResult,
} from "./hardening";
import { reducePlayerState, type PlayerState } from "./playerState";
import type { RemoteServerStatus } from "./remoteServer";
import type { RuntimePaths } from "./runtimePaths";

export class MainHardeningRuntime {
  private timer: NodeJS.Timeout | null = null;
  private cacheScan: CacheScanSnapshot = pendingCacheScan;
  private cacheScanInFlight: Promise<void> | null = null;
  private cacheScanCompletedAt = 0;
  private cacheScanEpoch = 0;
  private readonly cacheScanTtlMs = 30_000;

  constructor(
    private readonly options: {
      getRuntimePaths: () => RuntimePaths;
      getPlayerState: () => PlayerState;
      setPlayerState: (state: PlayerState) => void;
      getRemoteStatus: () => RemoteServerStatus | null;
      broadcast: () => void;
    },
  ) {}

  refresh(reason: string, options: { broadcast?: boolean } = {}): PlayerState {
    const paths = this.options.getRuntimePaths();
    const state = this.options.getPlayerState();
    const logRotation = appendRuntimeLog(paths, reason);
    const next = this.applySnapshot(state, logRotation);
    this.scheduleCacheScan(paths.cache, logRotation);
    if (options.broadcast ?? true) this.options.broadcast();
    return next;
  }

  private applySnapshot(
    state: PlayerState,
    logRotation: LogRotationResult,
  ): PlayerState {
    const paths = this.options.getRuntimePaths();
    const snapshot = inspectPartyHardening(
      paths,
      state,
      this.options.getRemoteStatus(),
      logRotation,
      this.cacheScan,
    );
    const next = reducePlayerState(state, {
      type: "update-hardening-runtime",
      health: snapshot.health,
      watchdogs: snapshot.watchdogs,
      remoteClients: snapshot.remoteClients,
    });
    this.options.setPlayerState(next);
    return next;
  }

  private scheduleCacheScan(
    cacheRoot: string,
    logRotation: LogRotationResult,
  ): void {
    if (this.cacheScanInFlight) return;
    if (
      this.cacheScan.status === "ready" &&
      Date.now() - this.cacheScanCompletedAt < this.cacheScanTtlMs
    ) {
      return;
    }

    const epoch = this.cacheScanEpoch;
    this.cacheScanInFlight = scanDirectoryIncrementally(cacheRoot)
      .then((scan) => {
        if (epoch !== this.cacheScanEpoch) return;
        this.cacheScan = scan;
        this.cacheScanCompletedAt = Date.now();
        this.applySnapshot(this.options.getPlayerState(), logRotation);
        this.options.broadcast();
      })
      .finally(() => {
        if (epoch === this.cacheScanEpoch) this.cacheScanInFlight = null;
      });
  }

  safeRefresh(reason: string): PlayerState {
    try {
      return this.refresh(reason);
    } catch (error) {
      const state = this.options.getPlayerState();
      const next = reducePlayerState(state, {
        type: "update-hardening-runtime",
        health: {
          overall: "error",
          cache: "error",
          library: "error",
          output: "error",
          logs: "error",
          remote: "error",
          worker: "error",
          checkedAt: new Date().toISOString(),
          cacheBytes: 0,
          cacheFiles: 0,
          issues: [
            {
              id: "hardening-check-failed",
              level: "error",
              message: error instanceof Error ? error.message : String(error),
            },
          ],
        },
        watchdogs: [],
        remoteClients: this.options.getRemoteStatus()?.websocketClients ?? 0,
      });
      this.options.setPlayerState(next);
      this.options.broadcast();
      return next;
    }
  }

  start(): void {
    this.timer ??= setInterval(() => {
      this.safeRefresh("periodic-health-check");
    }, 30_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cacheScanEpoch += 1;
    this.cacheScanInFlight = null;
  }
}
