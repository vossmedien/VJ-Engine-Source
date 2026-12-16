import { safeStorage } from "electron";
import type { AiVideoJobs } from "./aiVideoJobs";
import { CuratorClient } from "./curatorClient";
import type { CuratorJobs } from "./curatorJobs";
import { CuratorDeviceSessionStore } from "./curatorDeviceSession";
import { EventSetDatabase } from "./eventSetDatabase";
import { EventSetPreparationQueue } from "./eventSetPreparationQueue";
import { EventSetPreparationStore } from "./eventSetPreparationStore";
import type { EventSetRuntimeStatus } from "./eventSetApplicationContracts";
import { EventSetRuntime } from "./eventSetRuntime";

export function createMainEventSetRuntime(options: {
  runtimeRoot: string;
  appVersion: string;
  curatorJobs: CuratorJobs;
  aiVideoJobs: AiVideoJobs;
  onStatus: (status: EventSetRuntimeStatus) => void;
  onPreloadTrack?: (canonicalTrackId: string) => void;
}): EventSetRuntime {
  const sessions = new CuratorDeviceSessionStore(
    options.runtimeRoot,
    safeStorage,
  );
  const client = new CuratorClient(sessions);
  const database = new EventSetDatabase(options.runtimeRoot);
  const store = new EventSetPreparationStore(database.databaseFile());
  let runtime: EventSetRuntime | null = null;
  const queue = new EventSetPreparationQueue({
    store,
    startDiscovery: (request) => options.curatorJobs.start(request),
    getDiscovery: (id) => options.curatorJobs.get(id),
    cancelDiscovery: (id) => options.curatorJobs.cancel(id),
    startAi: (request) => options.aiVideoJobs.startEventRun(request),
    getAi: (id) => options.aiVideoJobs.getEventRun(id),
    cancelAi: (id) => options.aiVideoJobs.cancelEventRun(id),
    onUpdate: (job) => runtime?.preparationUpdated(job),
    maxConcurrentTasks: 2,
  });
  runtime = new EventSetRuntime({
    client,
    database,
    preparationQueue: queue,
    appVersion: options.appVersion,
    onStatus: options.onStatus,
    onPreloadTrack: options.onPreloadTrack,
  });
  return runtime;
}
