import type { AiVideoJobs } from "./aiVideoJobs";
import type { CuratorJobs } from "./curatorJobs";
import { createMainEventSetRuntime } from "./mainEventSetRuntime";
import { MainEventSetPlayback } from "./mainEventSetPlayback";
import type { EventSetRuntimeStatus } from "./eventSetApplicationContracts";
import type { EventSetRuntime } from "./eventSetRuntime";
import { EventSetVisualAssets } from "./eventSetVisualAssets";

export type MainEventSetCoordinator = {
  runtime: EventSetRuntime;
  reapply: () => void;
};

export function createMainEventSetCoordinator(options: {
  aiVideoJobs: AiVideoJobs;
  appVersion: string;
  curatorJobs: CuratorJobs;
  onStatus: (status: EventSetRuntimeStatus) => void;
  playbackEnabled?: () => boolean;
  queueAssets: (currentAssetIds: string[], nextAssetIds: string[]) => boolean;
  runtimeRoot: string;
}): MainEventSetCoordinator {
  const playback = new MainEventSetPlayback({
    assets: new EventSetVisualAssets(options.runtimeRoot),
    enabled: options.playbackEnabled,
    queueAssets: options.queueAssets,
  });
  const runtime = createMainEventSetRuntime({
    runtimeRoot: options.runtimeRoot,
    appVersion: options.appVersion,
    curatorJobs: options.curatorJobs,
    aiVideoJobs: options.aiVideoJobs,
    onStatus: (status) => {
      playback.apply(status);
      options.onStatus(status);
    },
  });

  return {
    runtime,
    reapply: () => playback.reapply(runtime.status()),
  };
}
