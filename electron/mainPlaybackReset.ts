import type { AiVideoJobs } from "./aiVideoJobs";
import type { CuratorJobs } from "./curatorJobs";
import { reducePlayerState, type PlayerState } from "./playerState";
import type { TrackPregenerationQueue } from "./trackPregenerationQueue";

export function resetMainPlaybackSession(options: {
  curatorJobs: CuratorJobs;
  cancelCuratorRun: (id: string) => unknown;
  trackPregenerationQueue: TrackPregenerationQueue | null;
  aiVideoJobs: AiVideoJobs | null;
  clearAutopilotSession: () => void;
  resetActiveSetTarget: () => void;
  getPlayerState: () => PlayerState;
  setPlayerState: (state: PlayerState) => void;
  broadcast: () => void;
}): PlayerState {
  for (const run of options.curatorJobs.list()) {
    if (run.status === "running") options.cancelCuratorRun(run.id);
  }
  options.trackPregenerationQueue?.cancelRunning("Playback session was reset.");
  for (const run of options.aiVideoJobs?.listEventRuns() ?? []) {
    if (run.status === "queued" || run.status === "running") {
      options.aiVideoJobs?.cancelEventRun(run.id);
    }
  }
  for (const job of options.aiVideoJobs?.list() ?? []) {
    if (job.status === "queued" || job.status === "running") {
      options.aiVideoJobs?.cancel(job.id);
    }
  }
  options.clearAutopilotSession();
  options.resetActiveSetTarget();
  const current = options.getPlayerState();
  const next = reducePlayerState(current, {
    type: "replace-playlist",
    playlist: [],
    libraryStatus: {
      ...current.controls.libraryStatus,
      activeSource: "library",
    },
  });
  options.setPlayerState(next);
  options.broadcast();
  return next;
}
