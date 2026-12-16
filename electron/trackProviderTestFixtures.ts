import type { CuratorLiveSourceStatus } from "./trackSourceContracts";

export function liveSourceFixture(
  patch: Partial<CuratorLiveSourceStatus> = {},
): CuratorLiveSourceStatus {
  return {
    connected: false,
    currentTrack: null,
    enabled: false,
    id: "playlist-curator",
    upcomingTracks: [],
    ...patch,
  };
}
