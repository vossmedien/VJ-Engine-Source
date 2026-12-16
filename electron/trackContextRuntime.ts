import type { PlayerCommand } from "./playerState";
import type { TrackPregenerationRunRequest } from "./trackPregenerationQueue";
import {
  shouldStartTrackAutopreload,
  trackAutopreloadRequestFromEnv,
} from "./trackAutopreload";
import { TrackContextPoller } from "./trackContextPoller";
import type { TrackSourcesStatus } from "./trackSourceContracts";

type ActiveTrackContext = Exclude<
  Extract<PlayerCommand, { type: "set-track-context" }>["context"],
  null
>;

export type TrackContextRuntime = Pick<
  TrackContextPoller,
  "refreshOnce" | "stop"
>;

export function startTrackContextRuntime(options: {
  dispatch: (command: PlayerCommand) => unknown;
  loadStatus: () => Promise<TrackSourcesStatus>;
  recognizeFallback?: () => Promise<unknown>;
  shouldPausePregeneration?: () => boolean;
  startPregeneration: (
    request: TrackPregenerationRunRequest,
  ) => Promise<unknown>;
  syncLibraryForTrack?: (context: ActiveTrackContext) => unknown;
}): TrackContextRuntime {
  const poller = new TrackContextPoller({
    dispatch: options.dispatch,
    loadStatus: options.loadStatus,
    onContextChange: (context) => {
      options.syncLibraryForTrack?.(context);
    },
    onContextsChange: async () => {
      if (options.shouldPausePregeneration?.()) {
        return;
      }

      const request = trackAutopreloadRequestFromEnv();

      if (shouldStartTrackAutopreload(request)) {
        await options.startPregeneration(request);
      }
    },
    recognizeFallback: options.recognizeFallback,
  });

  poller.start();
  return poller;
}
