import { TrackSourceCoordinator } from "./trackSourceCoordinator";
import type { EventSetStatusSource } from "./trackSourceContracts";
import type { MediaClip, PlayerState } from "./playerState";

export class MainTrackSourceRuntime {
  private current: TrackSourceCoordinator | null = null;
  private directPlaybackActive = false;
  private liveAudioInputActive = false;

  constructor(
    private readonly options: {
      eventSetStatus: EventSetStatusSource;
      getLibraryClips: () => MediaClip[];
      getPlayerState: () => PlayerState;
      getRuntimeRoot: () => string;
      onWarmVisualChanged: (assetId: string | null) => void;
    },
  ) {}

  coordinator(): TrackSourceCoordinator {
    this.current ??= new TrackSourceCoordinator({
      runtimeRoot: this.options.getRuntimeRoot(),
      eventSetStatus: this.options.eventSetStatus,
      onPlaybackSources: (sources) => {
        this.directPlaybackActive = sources.some(
          (source) =>
            source.authoritative &&
            source.connected &&
            Boolean(source.currentTrack),
        );
      },
      getLibraryClips: this.options.getLibraryClips,
      getRecentPlayback: () => {
        const history = this.options.getPlayerState().playbackHistory;
        return {
          assetIds: history.recentAssetIds.slice(0, 24),
          clipIds: history.recentClipIds.slice(0, 24),
        };
      },
      onWarmVisualChanged: this.options.onWarmVisualChanged,
      networkEnrichmentEnabled: () => !this.options.getPlayerState().outputOpen,
      suppressPlaylistSources: () => this.liveAudioInputActive,
    });
    return this.current;
  }

  playbackEnabled(): boolean {
    return !this.directPlaybackActive && !this.liveAudioInputActive;
  }

  setLiveAudioInputActive(active: boolean): boolean {
    if (active === this.liveAudioInputActive) return false;
    this.liveAudioInputActive = active;
    return true;
  }

  async dispose(): Promise<void> {
    await this.current?.dispose();
  }
}
