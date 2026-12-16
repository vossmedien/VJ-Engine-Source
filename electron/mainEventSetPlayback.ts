import type {
  EventSetRuntimeStatus,
  EventSetVisualAssetResolver,
} from "./eventSetApplicationContracts";

export class MainEventSetPlayback {
  private currentAssetSignature = "";
  private nextAssetSignature = "";

  constructor(
    private readonly options: {
      assets: EventSetVisualAssetResolver;
      enabled?: () => boolean;
      queueAssets: (
        currentAssetIds: string[],
        nextAssetIds: string[],
      ) => boolean;
    },
  ) {}

  apply(status: EventSetRuntimeStatus): void {
    if (this.options.enabled?.() === false) {
      this.currentAssetSignature = "";
      this.nextAssetSignature = "";
      return;
    }

    const versionId = status.state.activeVersionId;
    if (!versionId) return;
    const exactCurrentAssets = status.current?.canonicalTrackId
      ? this.options.assets.forTrack(status.current.canonicalTrackId)
      : [];
    const currentAssets = exactCurrentAssets.length
      ? exactCurrentAssets
      : this.options.assets.forPool(versionId);
    const nextAssets = status.next?.canonicalTrackId
      ? this.options.assets.forTrack(status.next.canonicalTrackId)
      : [];
    this.queueChanged(currentAssets, nextAssets);
  }

  reapply(status: EventSetRuntimeStatus): void {
    this.currentAssetSignature = "";
    this.nextAssetSignature = "";
    this.apply(status);
  }

  private queueChanged(
    currentAssetIds: string[],
    nextAssetIds: string[],
  ): void {
    const currentSignature = currentAssetIds.join("|");
    const nextSignature = nextAssetIds.join("|");
    if (
      currentSignature === this.currentAssetSignature &&
      nextSignature === this.nextAssetSignature
    )
      return;
    if (currentAssetIds.length || nextAssetIds.length) {
      if (!this.options.queueAssets(currentAssetIds, nextAssetIds)) return;
      this.currentAssetSignature = currentSignature;
      this.nextAssetSignature = nextSignature;
    }
  }
}
