import { annotateAutopilotAiFallback } from "./autopilotContinuationBlock";
import { autopilotAiRefillRequest } from "./autopilotAiRefill";
import type { AiVideoJobs } from "./aiVideoJobs";
import {
  CuratorJobs,
  type CuratorRunRequest,
  type CuratorRunStatus,
} from "./curatorJobs";
import {
  continueAutopilotCuratorRun,
  curatorCompletionSyncOptions,
  curatorRunChangedLibrary,
  initialSetAutopilotWorkerRequest,
} from "./curatorPlaylistSync";
import type { MainLibrarySyncOptions } from "./mainMediaRuntime";
import type { PlayerState } from "./playerState";
import {
  findActiveSetAutopilotRun,
  isSetAutopilotRequest,
  SetAutopilotSessionStore,
  setAutopilotCompletionAction,
  setAutopilotResumeSyncOptions,
  setAutopilotTargetReached,
  shouldSyncLibraryBeforeSetAutopilotStart,
} from "./setAutopilotSession";
import type { TrackPregenerationQueue } from "./trackPregenerationQueue";
import type { WorkerRunner } from "./workerRunner";

export class MainCuratorRuntime {
  private curatorJobs: CuratorJobs | null = null;
  private sessionStore: SetAutopilotSessionStore | null = null;

  constructor(
    private readonly options: {
      worker: () => WorkerRunner;
      runtimeRoot: () => string;
      getPlayerState: () => PlayerState;
      refreshLibrary: (options: MainLibrarySyncOptions) => PlayerState;
      aiVideoJobs: () => AiVideoJobs;
      trackPregenerationQueue: () => TrackPregenerationQueue | null;
    },
  ) {}

  jobs(): CuratorJobs {
    this.curatorJobs ??= new CuratorJobs({
      worker: this.options.worker(),
      dataDir: this.options.runtimeRoot(),
      onCompleted: (run, request) => this.onCompleted(run, request),
    });
    return this.curatorJobs;
  }

  sessions(): SetAutopilotSessionStore {
    this.sessionStore ??= new SetAutopilotSessionStore(
      this.options.runtimeRoot(),
    );
    return this.sessionStore;
  }

  start(request: CuratorRunRequest): CuratorRunStatus {
    const isSetRun = isSetAutopilotRequest(request);
    const jobs = this.jobs();
    const active = isSetRun ? findActiveSetAutopilotRun(jobs.list()) : null;
    if (active) return active;
    let workerRequest = request;
    if (shouldSyncLibraryBeforeSetAutopilotStart(request)) {
      const state = this.options.refreshLibrary(
        setAutopilotResumeSyncOptions(request),
      );
      if (isSetRun && setAutopilotTargetReached(state, request)) {
        this.sessions().clearAll();
        return jobs.completeWithoutWorker(request, "target-already-reached");
      }
      workerRequest = initialSetAutopilotWorkerRequest(state, request);
    }
    if (isSetRun) {
      this.options
        .trackPregenerationQueue()
        ?.cancelRunning("Track pregeneration paused by set autopilot.");
    }
    const run = jobs.start(workerRequest);
    if (isSetRun) this.sessions().save(workerRequest, run);
    return run;
  }

  cancel(id: string): CuratorRunStatus | null {
    const job = this.jobs().get(id);
    const cancelled = this.jobs().cancel(id);
    if (
      job?.operationScope === "set-autopilot" ||
      job?.operationScope === "set-autopilot-continuation"
    )
      this.sessions().clearAll();
    return cancelled;
  }

  hasActiveSetRun(): boolean {
    return findActiveSetAutopilotRun(this.jobs().list()) !== null;
  }

  shouldPauseTrackPregeneration(): boolean {
    if (this.hasActiveSetRun()) return true;
    const snapshot = this.sessions().load();
    return Boolean(
      snapshot &&
      !setAutopilotTargetReached(
        this.options.getPlayerState(),
        snapshot.request,
      ),
    );
  }

  private onCompleted(run: CuratorRunStatus, request: CuratorRunRequest): void {
    const state = curatorRunChangedLibrary(run)
      ? this.options.refreshLibrary(curatorCompletionSyncOptions(request))
      : this.options.getPlayerState();
    const aiJobs = this.options.aiVideoJobs();
    const continuation = annotateAutopilotAiFallback(request, {
      budget: aiJobs.budgetSummary(),
      hasActiveEventRun: hasActiveEventModeRun(aiJobs),
      paidProviderAvailable:
        Boolean(process.env.GEMINI_API_KEY) &&
        !aiJobs.hasProviderSpendCapBlock(),
    });
    const aiStarted = this.startAiRefill(state, continuation, run);
    if (aiStarted) {
      this.updateSession(state, continuation, true);
      return;
    }
    const continued = continueAutopilotCuratorRun(
      state,
      continuation,
      run,
      (next) => this.start(next),
    );
    this.updateSession(state, continuation, continued);
  }

  private startAiRefill(
    state: PlayerState,
    request: CuratorRunRequest,
    run: CuratorRunStatus,
  ): boolean {
    const aiJobs = this.options.aiVideoJobs();
    const refill = autopilotAiRefillRequest({
      budget: aiJobs.budgetSummary(),
      hasActiveEventRun: hasActiveEventModeRun(aiJobs),
      paidProviderAvailable:
        Boolean(process.env.GEMINI_API_KEY) &&
        !aiJobs.hasProviderSpendCapBlock(),
      request,
      run,
      state,
    });
    if (!refill) return false;
    aiJobs.startEventRun(refill);
    return true;
  }

  private updateSession(
    state: PlayerState,
    request: CuratorRunRequest,
    continued: boolean,
  ): void {
    const store = this.sessions();
    switch (setAutopilotCompletionAction(state, request, continued)) {
      case "clear":
        store.clear();
        break;
      case "save-current":
        store.save(request);
        break;
      case "ignore":
      case "keep":
        break;
    }
  }
}

function hasActiveEventModeRun(aiJobs: AiVideoJobs): boolean {
  return aiJobs
    .listEventRuns()
    .some((run) => run.status === "queued" || run.status === "running");
}
