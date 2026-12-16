import type { LibraryPlaylistSyncMode } from "./libraryPlaylistSync";
import type { PlayerState } from "./playerState";
import {
  setAutopilotResumeSyncOptions,
  setAutopilotTargetReached,
  type SetAutopilotSessionSnapshot,
} from "./setAutopilotSession";

export type LibrarySyncOptions = {
  minDurationSeconds?: number;
  mode?: LibraryPlaylistSyncMode;
  targetCount?: number;
  targetDurationSeconds?: number;
};

export function setAutopilotAwareLibrarySyncOptions({
  options,
  snapshot,
  state,
}: {
  options: LibrarySyncOptions;
  snapshot: SetAutopilotSessionSnapshot | null;
  state: PlayerState;
}): LibrarySyncOptions {
  if (!snapshot || options.mode === "fill-target") {
    return options;
  }

  const fillOptions = setAutopilotResumeSyncOptions(snapshot.request);

  if (setAutopilotTargetReached(state, snapshot.request)) {
    return options;
  }

  return {
    ...options,
    ...fillOptions,
    minDurationSeconds:
      fillOptions.minDurationSeconds ?? options.minDurationSeconds,
  };
}
