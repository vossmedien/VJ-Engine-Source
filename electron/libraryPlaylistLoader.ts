import { loadLibraryPlaylist } from "./library";
import type { RemoteServer } from "./remoteServer";

export type RemoteLibraryPlaylistOptions = {
  expandSegments?: boolean;
  maxSegmentsPerAsset?: number;
  minNetworkDurationSeconds?: number;
  minNetworkMotion?: number;
  playlistSafeOnly?: boolean;
};

export function loadRemoteLibraryPlaylist({
  limit,
  mediaUrlForAsset,
  options = {},
  remote,
  runtimeRoot,
}: {
  limit?: number;
  mediaUrlForAsset: (
    remote: RemoteServer,
    assetId: string,
    kind: "proxy" | "poster" | "thumbnail",
  ) => string;
  options?: RemoteLibraryPlaylistOptions;
  remote: RemoteServer;
  runtimeRoot: string;
}): ReturnType<typeof loadLibraryPlaylist> {
  return loadLibraryPlaylist({
    runtimeRoot,
    expandSegments: options.expandSegments ?? true,
    maxSegmentsPerAsset: options.maxSegmentsPerAsset,
    playlistSafeOnly: options.playlistSafeOnly,
    minQualityScore: Number(process.env.VJ_ENGINE_MIN_QUALITY_SCORE || 0),
    minNetworkDurationSeconds:
      options.minNetworkDurationSeconds ??
      Number(process.env.VJ_ENGINE_MIN_NETWORK_DURATION_SECONDS || 15),
    maxNetworkDurationSeconds: Number(
      process.env.VJ_ENGINE_MAX_NETWORK_DURATION_SECONDS || 420,
    ),
    minNetworkMotion: Number(process.env.VJ_ENGINE_MIN_NETWORK_MOTION || 0.035),
    ...(options.minNetworkMotion !== undefined
      ? { minNetworkMotion: options.minNetworkMotion }
      : {}),
    minNetworkSceneCuts: Number(
      process.env.VJ_ENGINE_MIN_NETWORK_SCENE_CUTS || 2,
    ),
    limit,
    mediaUrlForAsset: (assetId, kind) =>
      mediaUrlForAsset(remote, assetId, kind),
  });
}
