import type { LayerKey, VideoLayerState } from "./playerTypes";

export function createLayerState(
  key: LayerKey,
  clipId: string | null,
): VideoLayerState {
  return {
    key,
    clipId,
    status: clipId ? "ready" : "empty",
    error: null,
  };
}

export function inactiveLayer(activeLayer: LayerKey): LayerKey {
  return activeLayer === "A" ? "B" : "A";
}
