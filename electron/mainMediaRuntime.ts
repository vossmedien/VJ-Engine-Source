import { loadLibraryAssetClip, loadLibraryPlaylist } from "./library";
import { findPlaybackClipForAsset } from "./libraryPlayback";
import {
  removeLibraryAssetFromDatabase,
  scheduleLibraryAssetFileDeletion,
} from "./libraryManagement";
import {
  libraryLoadOptionsForActiveSet,
  syncLibraryPlaylist,
  type LibraryPlaylistSyncMode,
} from "./libraryPlaylistSync";
import { loadRemoteLibraryPlaylist } from "./libraryPlaylistLoader";
import { queueClipNext } from "./libraryQueue";
import {
  enqueuePregeneratedAssetClips,
  queueEventSetAssetPacks,
} from "./pregenerationPlaylist";
import type { MediaClip, PlayerState } from "./playerState";
import type { RemoteServer } from "./remoteServer";
import type { SetAutopilotSessionSnapshot } from "./setAutopilotSession";
import { setAutopilotAwareLibrarySyncOptions } from "./setAutopilotLibrarySync";

export type MainLibrarySyncOptions = {
  mode?: LibraryPlaylistSyncMode;
  minDurationSeconds?: number;
  targetCount?: number;
  targetDurationSeconds?: number;
};

export class MainMediaRuntime {
  private cachedLibraryClips: MediaClip[] = [];
  private knownLibraryClipIds = new Set<string>();
  private activeSetTargetDurationSeconds: number | undefined;

  constructor(
    private readonly options: {
      getRuntimeRoot: () => string;
      getRemote: () => RemoteServer | null;
      getPlayerState: () => PlayerState;
      setPlayerState: (state: PlayerState) => void;
      getAutopilotSnapshot: () => SetAutopilotSessionSnapshot | null;
      hasActiveAutopilotRun: () => boolean;
      refreshHardening: (
        reason: string,
        options?: { broadcast?: boolean },
      ) => void;
      broadcastPlayerState: () => void;
      sendLibraryAssets: (clips: MediaClip[]) => void;
    },
  ) {}

  cachedClips(): MediaClip[] {
    return this.cachedLibraryClips;
  }

  resetActiveSetTarget(): void {
    this.activeSetTargetDurationSeconds = undefined;
  }

  refresh(options: MainLibrarySyncOptions = {}): PlayerState {
    const remote = this.options.getRemote();
    if (!remote) return this.options.getPlayerState();
    this.apply(remote, options);
    this.options.refreshHardening("library-refresh", { broadcast: false });
    this.options.broadcastPlayerState();
    return this.options.getPlayerState();
  }

  loadClips(remote: RemoteServer): MediaClip[] {
    return this.loadPlaylist(remote, 200, {
      expandSegments: false,
      playlistSafeOnly: false,
    }).clips;
  }

  playbackClip(remote: RemoteServer, assetId: string): MediaClip | null {
    return findPlaybackClipForAsset({
      assetId,
      fallbackClip: this.loadAssetClip(remote, assetId),
      libraryClips: this.cachedLibraryClips.length
        ? this.cachedLibraryClips
        : this.loadPlaylist(remote, 200).clips,
      playlist: this.options.getPlayerState().playlist,
    });
  }

  queuePregeneratedAssets(assetIds: string[] | undefined): boolean {
    const remote = this.options.getRemote();
    if (!remote) return false;
    const result = enqueuePregeneratedAssetClips({
      assetIds,
      loadClip: (assetId) => this.playbackClip(remote, assetId),
      state: this.options.getPlayerState(),
    });
    this.options.setPlayerState(result.state);
    if (!result.changed) return false;
    this.options.refreshHardening("track-pregeneration-asset", {
      broadcast: false,
    });
    this.options.broadcastPlayerState();
    return true;
  }

  queueEventSetAssets(
    currentAssetIds: string[],
    nextAssetIds: string[],
  ): boolean {
    const remote = this.options.getRemote();
    if (!remote) return false;
    const result = queueEventSetAssetPacks({
      currentAssetIds,
      loadClip: (assetId) => this.playbackClip(remote, assetId),
      nextAssetIds,
      state: this.options.getPlayerState(),
    });
    this.options.setPlayerState(result.state);
    if (!result.changed) return false;
    this.options.refreshHardening("event-set-asset-packs", {
      broadcast: false,
    });
    this.options.broadcastPlayerState();
    return true;
  }

  handleReadyAsset(assetId: string, playNext: boolean): void {
    if (!playNext) {
      this.refresh({ mode: "append-new" });
      return;
    }
    this.queueReadyAssetNext(assetId);
  }

  deleteAsset(assetId: string): void {
    try {
      const deletion = removeLibraryAssetFromDatabase(
        this.options.getRuntimeRoot(),
        assetId,
      );
      this.refresh({ mode: "replace" });
      scheduleLibraryAssetFileDeletion(deletion);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Library delete failed: ${message}`);
      this.options.broadcastPlayerState();
    }
  }

  mediaUrl(
    remote: RemoteServer,
    assetId: string,
    kind: "proxy" | "poster" | "thumbnail",
  ): string {
    const status = remote.status(true);
    const url = new URL(
      `http://127.0.0.1:${status.port}/api/media/assets/${assetId}/${kind}`,
    );
    url.searchParams.set("token", status.token ?? "");
    return url.toString();
  }

  private apply(remote: RemoteServer, options: MainLibrarySyncOptions): void {
    const state = this.options.getPlayerState();
    const syncOptions = setAutopilotAwareLibrarySyncOptions({
      options,
      snapshot: this.options.getAutopilotSnapshot(),
      state,
    });
    if (
      syncOptions.mode === "fill-target" &&
      syncOptions.targetDurationSeconds
    ) {
      this.activeSetTargetDurationSeconds = syncOptions.targetDurationSeconds;
    } else if (
      syncOptions.mode === "replace" &&
      !this.options.hasActiveAutopilotRun()
    ) {
      this.activeSetTargetDurationSeconds = undefined;
    }
    const loadOptions = libraryLoadOptionsForActiveSet({
      activeSetTargetDurationSeconds: this.activeSetTargetDurationSeconds,
      minDurationSeconds: syncOptions.minDurationSeconds,
      mode: syncOptions.mode,
      targetCount: syncOptions.targetCount,
      targetDurationSeconds: syncOptions.targetDurationSeconds,
    });
    const library = this.loadPlaylist(remote, loadOptions.limit, {
      expandSegments: true,
      maxSegmentsPerAsset: loadOptions.maxSegmentsPerAsset,
      minNetworkDurationSeconds: loadOptions.minNetworkDurationSeconds,
      minNetworkMotion: loadOptions.minNetworkMotion,
    });
    const synced = syncLibraryPlaylist({
      knownClipIds: this.knownLibraryClipIds,
      libraryClips: library.clips,
      libraryStatus: library.status,
      mode: syncOptions.mode ?? "replace",
      state,
      targetCount: syncOptions.targetCount,
      targetDurationSeconds: syncOptions.targetDurationSeconds,
    });
    this.options.setPlayerState(synced.state);
    this.knownLibraryClipIds = synced.knownClipIds;
    this.refreshCache(remote);
  }

  private refreshCache(remote: RemoteServer): void {
    try {
      this.cachedLibraryClips = this.loadClips(remote);
      this.options.sendLibraryAssets(this.cachedLibraryClips);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Library cache refresh failed: ${message}`);
    }
  }

  private loadPlaylist(
    remote: RemoteServer,
    limit?: number,
    options: {
      expandSegments?: boolean;
      maxSegmentsPerAsset?: number;
      minNetworkDurationSeconds?: number;
      minNetworkMotion?: number;
      playlistSafeOnly?: boolean;
    } = {},
  ): ReturnType<typeof loadLibraryPlaylist> {
    return loadRemoteLibraryPlaylist({
      limit,
      mediaUrlForAsset: (server, assetId, kind) =>
        this.mediaUrl(server, assetId, kind),
      options,
      remote,
      runtimeRoot: this.options.getRuntimeRoot(),
    });
  }

  private loadAssetClip(
    remote: RemoteServer,
    assetId: string,
  ): MediaClip | null {
    return loadLibraryAssetClip(
      {
        runtimeRoot: this.options.getRuntimeRoot(),
        mediaUrlForAsset: (id, kind) => this.mediaUrl(remote, id, kind),
      },
      assetId,
    );
  }

  private queueReadyAssetNext(assetId: string, attempt = 0): void {
    const remote = this.options.getRemote();
    const clip = remote ? this.playbackClip(remote, assetId) : null;
    if (clip) {
      this.options.setPlayerState(
        queueClipNext(this.options.getPlayerState(), clip),
      );
      this.refresh({ mode: "append-new" });
      return;
    }
    if (attempt < 8) {
      setTimeout(() => this.queueReadyAssetNext(assetId, attempt + 1), 150);
      return;
    }
    this.refresh({ mode: "append-new" });
  }
}
