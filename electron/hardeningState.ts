export type PartyModeName = "offline" | "safe" | "lowResource";

export type RuntimeHealthStatus = "ok" | "warn" | "error";

export type RuntimeHealthIssue = {
  id: string;
  level: "info" | "warn" | "error";
  message: string;
};

export type RuntimeWatchdog = {
  id: string;
  label: string;
  status: RuntimeHealthStatus;
  lastSeenAt: string;
  message: string;
};

export type RuntimeHardeningState = {
  modes: Record<PartyModeName, boolean>;
  health: {
    overall: RuntimeHealthStatus;
    cache: RuntimeHealthStatus;
    library: RuntimeHealthStatus;
    output: RuntimeHealthStatus;
    logs: RuntimeHealthStatus;
    remote: RuntimeHealthStatus;
    worker: RuntimeHealthStatus;
    checkedAt: string;
    cacheBytes: number;
    cacheFiles: number;
    issues: RuntimeHealthIssue[];
  };
  warmup: {
    status: "idle" | "running" | "ready" | "error";
    warmedClipIds: string[];
    targetClipCount: number;
    message: string;
  };
  watchdogs: RuntimeWatchdog[];
  session: {
    startedAt: string;
    uptimeSeconds: number;
    clipsPlayed: number;
    schedulerSwitches: number;
    layerErrors: number;
    outputRecoveries: number;
    remoteClients: number;
  };
};

export function createInitialRuntimeHardeningState(): RuntimeHardeningState {
  const startedAt = new Date().toISOString();

  return {
    modes: {
      offline: false,
      safe: false,
      lowResource: false,
    },
    health: {
      overall: "warn",
      cache: "warn",
      library: "warn",
      output: "warn",
      logs: "warn",
      remote: "warn",
      worker: "ok",
      checkedAt: startedAt,
      cacheBytes: 0,
      cacheFiles: 0,
      issues: [
        {
          id: "health-pending",
          level: "info",
          message: "Runtime health check pending.",
        },
      ],
    },
    warmup: {
      status: "idle",
      warmedClipIds: [],
      targetClipCount: 0,
      message: "Warmup waiting for output window.",
    },
    watchdogs: [
      {
        id: "worker-jobs",
        label: "Worker Jobs",
        status: "ok",
        lastSeenAt: startedAt,
        message: "No worker jobs observed yet.",
      },
    ],
    session: {
      startedAt,
      uptimeSeconds: 0,
      clipsPlayed: 0,
      schedulerSwitches: 0,
      layerErrors: 0,
      outputRecoveries: 0,
      remoteClients: 0,
    },
  };
}
