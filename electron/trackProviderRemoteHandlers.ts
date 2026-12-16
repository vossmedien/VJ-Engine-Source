import type { TrackSourceCoordinator } from "./trackSourceCoordinator";

export type TrackProviderRemoteHandlers = {
  getTrackProviderStatus: () => Promise<unknown>;
  importTrackSetlist: (payload: unknown) => Promise<unknown>;
  clearTrackSetlist: () => Promise<unknown>;
  setActiveTrackSetlist: (payload: unknown) => Promise<unknown>;
  selectTrackSource: (payload: unknown) => Promise<unknown>;
  recognizeWithShazamKit: () => Promise<unknown>;
};

export function createTrackProviderRemoteHandlers({
  provider,
  refresh,
}: {
  provider: () => TrackSourceCoordinator;
  refresh: () => Promise<void>;
}): TrackProviderRemoteHandlers {
  return {
    getTrackProviderStatus: () => provider().status(),
    importTrackSetlist: async (payload) => {
      const result = await provider().importSetlist(payload);
      await refresh();
      return result;
    },
    clearTrackSetlist: async () => {
      const result = provider().clearSetlist();
      await refresh();
      return result;
    },
    setActiveTrackSetlist: async (payload) => {
      const result = provider().setActiveSetlistTrack(payload);
      await refresh();
      return result;
    },
    selectTrackSource: async (payload) => {
      const result = provider().setSourceSelection(payload);
      await refresh();
      return result;
    },
    recognizeWithShazamKit: async () => {
      const result = await provider().recognizeWithShazamKit();
      await refresh();
      return result;
    },
  };
}
