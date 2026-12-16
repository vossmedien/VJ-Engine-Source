import fs from "node:fs";
import path from "node:path";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import {
  autopilotCompletionTargetDurationSeconds,
  curatorCompletionSyncOptions,
  nextAutopilotCuratorRequest,
} from "./curatorPlaylistSync";
import {
  playlistCoverageTargetReached,
  playlistPlaybackCoverageSeconds,
} from "./playlistCoverage";
import type { PlayerState } from "./playerState";

export type SetAutopilotSessionSnapshot = {
  lastRunId?: string;
  request: CuratorRunRequest;
  updatedAt: string;
  version: 1;
};

export type SetAutopilotCompletionAction =
  "clear" | "ignore" | "keep" | "save-current";

export class SetAutopilotSessionStore {
  private readonly filePath: string;
  private readonly lastRequestPath: string;

  constructor(runtimeRoot: string) {
    this.filePath = path.join(runtimeRoot, "set-autopilot-session.json");
    this.lastRequestPath = path.join(
      runtimeRoot,
      "last-set-autopilot-request.json",
    );
  }

  load(): SetAutopilotSessionSnapshot | null {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      return normalizeSnapshot(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  save(
    request: CuratorRunRequest,
    run?: Pick<CuratorRunStatus, "id">,
  ): SetAutopilotSessionSnapshot | null {
    if (!isSetAutopilotRequest(request)) {
      return null;
    }

    const snapshot: SetAutopilotSessionSnapshot = {
      ...(run?.id ? { lastRunId: run.id } : {}),
      request,
      updatedAt: new Date().toISOString(),
      version: 1,
    };

    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
    this.saveLastRequest(snapshot);
    return snapshot;
  }

  clear(): void {
    fs.rmSync(this.filePath, { force: true });
  }

  clearAll(): void {
    this.clear();
    fs.rmSync(this.lastRequestPath, { force: true });
  }

  loadLastRequest(): SetAutopilotSessionSnapshot | null {
    try {
      const raw = fs.readFileSync(this.lastRequestPath, "utf8");
      return normalizeSnapshot(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  restoreLastRequest(
    run?: Pick<CuratorRunStatus, "id">,
  ): SetAutopilotSessionSnapshot | null {
    const snapshot = this.loadLastRequest();

    if (!snapshot) {
      return null;
    }

    return this.save(snapshot.request, run ?? { id: snapshot.lastRunId ?? "" });
  }

  private saveLastRequest(snapshot: SetAutopilotSessionSnapshot): void {
    fs.mkdirSync(path.dirname(this.lastRequestPath), { recursive: true });
    fs.writeFileSync(
      this.lastRequestPath,
      `${JSON.stringify(snapshot, null, 2)}\n`,
    );
  }
}

export function isSetAutopilotRequest(request: CuratorRunRequest): boolean {
  const scope = String(request.sourceMetadata?.operation_scope ?? "");

  return scope === "set-autopilot" || scope === "set-autopilot-continuation";
}

export function findActiveSetAutopilotRun(
  runs: CuratorRunStatus[],
): CuratorRunStatus | null {
  return (
    runs.find(
      (run) =>
        run.status === "running" &&
        (run.operationScope === "set-autopilot" ||
          run.operationScope === "set-autopilot-continuation"),
    ) ?? null
  );
}

export function shouldSyncLibraryBeforeSetAutopilotStart(
  request: CuratorRunRequest,
): boolean {
  return request.sourceMetadata?.operation_scope === "set-autopilot";
}

export function setAutopilotTargetReached(
  state: PlayerState,
  request: CuratorRunRequest,
): boolean {
  const targetDurationSeconds = positiveNumber(request.targetDurationSeconds);
  const targetCount = positiveNumber(request.targetCount);
  const playlistDuration = playlistDurationSeconds(state);

  return playlistCoverageTargetReached({
    playlistCount: state.playlist.length,
    playlistDurationSeconds: playlistDuration,
    targetCount: targetCount ?? undefined,
    targetDurationSeconds: targetDurationSeconds
      ? autopilotCompletionTargetDurationSeconds(targetDurationSeconds)
      : undefined,
  });
}

export function setAutopilotCompletionAction(
  state: PlayerState,
  request: CuratorRunRequest,
  continued: boolean,
): SetAutopilotCompletionAction {
  if (!isSetAutopilotRequest(request)) {
    return "ignore";
  }

  if (setAutopilotTargetReached(state, request)) {
    return "clear";
  }

  return continued ? "keep" : "save-current";
}

export function setAutopilotResumeSyncOptions(
  request: CuratorRunRequest,
): ReturnType<typeof curatorCompletionSyncOptions> {
  return curatorCompletionSyncOptions(request);
}

export function nextSetAutopilotResumeRequest(
  state: PlayerState,
  snapshot: SetAutopilotSessionSnapshot,
): CuratorRunRequest | null {
  if (setAutopilotTargetReached(state, snapshot.request)) {
    return null;
  }

  return nextAutopilotCuratorRequest(
    state,
    snapshot.request,
    resumeCompletedRun(snapshot),
  );
}

export function recoverSetAutopilotSession(
  store: SetAutopilotSessionStore,
  state: PlayerState,
): SetAutopilotSessionSnapshot | null {
  const active = store.load();

  if (active) {
    if (!setAutopilotSessionCanResume(state, active)) {
      store.clear();
      return null;
    }

    return active;
  }

  const lastRequest = store.loadLastRequest();

  if (!lastRequest || !setAutopilotSessionCanResume(state, lastRequest)) {
    return null;
  }

  return store.restoreLastRequest();
}

function setAutopilotSessionCanResume(
  state: PlayerState,
  snapshot: SetAutopilotSessionSnapshot,
): boolean {
  if (setAutopilotTargetReached(state, snapshot.request)) {
    return false;
  }

  return nextSetAutopilotResumeRequest(state, snapshot) !== null;
}

function resumeCompletedRun(
  snapshot: SetAutopilotSessionSnapshot,
): CuratorRunStatus {
  return {
    createdAt: snapshot.updatedAt,
    id: snapshot.lastRunId ?? "set_autopilot_resume",
    providers: snapshot.request.providers ?? [],
    status: "completed",
    style: snapshot.request.style ?? "",
    summary: {},
  };
}

function normalizeSnapshot(value: unknown): SetAutopilotSessionSnapshot | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const record = value as Partial<SetAutopilotSessionSnapshot>;
  const request = normalizeRequest(record.request);

  if (!request || !isSetAutopilotRequest(request)) {
    return null;
  }

  return {
    ...(typeof record.lastRunId === "string"
      ? { lastRunId: record.lastRunId }
      : {}),
    request,
    updatedAt:
      typeof record.updatedAt === "string"
        ? record.updatedAt
        : new Date(0).toISOString(),
    version: 1,
  };
}

function normalizeRequest(value: unknown): CuratorRunRequest | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const request = value as CuratorRunRequest;

  if (!positiveNumber(request.targetDurationSeconds)) {
    return null;
  }

  return request;
}

function playlistDurationSeconds(state: PlayerState): number {
  return playlistPlaybackCoverageSeconds(state.playlist, {
    maxClipLoops: state.visual.settings.maxClipLoops,
  });
}

function positiveNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
