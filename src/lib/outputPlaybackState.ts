import type { PlayerState } from "./player";

export function outputPlaybackSignature(state: PlayerState): string {
  return JSON.stringify({
    activeLayer: state.activeLayer,
    blackout: state.controls.blackout,
    crossfade: state.crossfade,
    layers: {
      A: layerSignature(state.layers.A),
      B: layerSignature(state.layers.B),
    },
    outputOpen: state.outputOpen,
    playbackRates: state.visual.layerPlaybackRates,
    playing: state.playing,
    playlist: state.playlist.map((clip) => ({
      durationSeconds: clip.durationSeconds,
      id: clip.id,
      posterSrc: clip.posterSrc,
      segmentEndSeconds: clip.segmentEndSeconds,
      segmentStartSeconds: clip.segmentStartSeconds,
      src: clip.src,
    })),
    schedulerEnabled: state.visual.settings.enabled,
    selectedClipId: state.selectedClipId,
    transitionMs: state.visual.crossfadeMs,
  });
}

function layerSignature(layer: PlayerState["layers"]["A"]): object {
  return {
    clipId: layer.clipId,
    error: layer.error,
    status: layer.status,
  };
}
