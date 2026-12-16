import { annotateAutopilotAiFallback } from "./autopilotContinuationBlock";
import type { AiVideoJobs } from "./aiVideoJobs";
import type { CuratorRunRequest } from "./curatorJobs";
import type { MainLibrarySyncOptions } from "./mainMediaRuntime";
import type { PlayerState } from "./playerState";
import {
  nextSetAutopilotResumeRequest,
  recoverSetAutopilotSession,
  setAutopilotResumeSyncOptions,
  setAutopilotTargetReached,
  type SetAutopilotSessionStore,
} from "./setAutopilotSession";

export class MainSetAutopilotWatchdog {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: {
      remoteAvailable: () => boolean;
      hasActiveSetRun: () => boolean;
      store: () => SetAutopilotSessionStore;
      getPlayerState: () => PlayerState;
      aiJobs: () => AiVideoJobs;
      refreshLibrary: (options: MainLibrarySyncOptions) => PlayerState;
      startCuratorRun: (request: CuratorRunRequest) => unknown;
    },
  ) {}

  start(): void {
    this.timer ??= setInterval(() => this.resume(), 8_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  resume(): void {
    if (!this.options.remoteAvailable() || this.options.hasActiveSetRun())
      return;
    const store = this.options.store();
    const snapshot = recoverSetAutopilotSession(
      store,
      this.options.getPlayerState(),
    );
    const aiJobs = this.options.aiJobs();
    if (!snapshot || hasActiveEventRun(aiJobs)) return;
    const request = annotateAutopilotAiFallback(snapshot.request, {
      budget: aiJobs.budgetSummary(),
      hasActiveEventRun: false,
      paidProviderAvailable:
        Boolean(process.env.GEMINI_API_KEY) &&
        !aiJobs.hasProviderSpendCapBlock(),
    });
    const refreshed = this.options.refreshLibrary(
      setAutopilotResumeSyncOptions(request),
    );
    if (setAutopilotTargetReached(refreshed, request)) {
      store.clear();
      return;
    }
    const next = nextSetAutopilotResumeRequest(refreshed, {
      ...snapshot,
      request,
    });
    if (next) {
      this.options.startCuratorRun(next);
      return;
    }
    store.save(request);
  }
}

function hasActiveEventRun(aiJobs: AiVideoJobs): boolean {
  return aiJobs
    .listEventRuns()
    .some((run) => run.status === "queued" || run.status === "running");
}
