import type { LayerKey } from "./playerTypes";

type LayerValues<T> = Record<LayerKey, T>;

export function readyAwareLayerOpacities({
  crossfade,
  clipIds,
  readyClipIds,
}: {
  crossfade: number;
  clipIds: LayerValues<string | null>;
  readyClipIds: LayerValues<string | null>;
}): LayerValues<number> {
  const desired = {
    A: Math.max(0, Math.min(1, 1 - crossfade)),
    B: Math.max(0, Math.min(1, crossfade)),
  };
  const unreadyVisibleLayer = (["A", "B"] as const).find(
    (layer) =>
      desired[layer] > 0 &&
      Boolean(clipIds[layer]) &&
      readyClipIds[layer] !== clipIds[layer],
  );

  if (!unreadyVisibleLayer) {
    return desired;
  }

  const fallbackLayer: LayerKey = unreadyVisibleLayer === "A" ? "B" : "A";
  const fallbackReady =
    Boolean(clipIds[fallbackLayer]) &&
    readyClipIds[fallbackLayer] === clipIds[fallbackLayer];

  if (!fallbackReady) {
    return desired;
  }

  return {
    A: fallbackLayer === "A" ? 1 : 0,
    B: fallbackLayer === "B" ? 1 : 0,
  };
}
