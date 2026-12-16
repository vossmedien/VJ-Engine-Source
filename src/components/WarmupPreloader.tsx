import { useCallback, useEffect, useMemo, useRef } from "react";
import type { MediaClip, PlayerState } from "../lib/player";
import type { RuntimeHardeningState } from "../lib/hardening";
import { replaceMediaElement } from "../lib/mediaElementLifecycle";
import { selectWarmupClips } from "../lib/warmupSelection";

type WarmupPreloaderProps = {
  playerState: PlayerState;
  onStatus: (warmup: RuntimeHardeningState["warmup"]) => void;
};

export function WarmupPreloader({
  playerState,
  onStatus,
}: WarmupPreloaderProps) {
  const readyClipIdsRef = useRef<Set<string>>(new Set());
  const layerAClipId = playerState.layers.A.clipId;
  const layerBClipId = playerState.layers.B.clipId;
  const lowResource = playerState.hardening.modes.lowResource;
  const targetClips = useMemo(
    () =>
      selectWarmupClips(
        playerState.playlist,
        playerState.selectedClipId,
        [layerAClipId, layerBClipId],
        lowResource,
      ),
    [
      layerAClipId,
      layerBClipId,
      lowResource,
      playerState.playlist,
      playerState.selectedClipId,
    ],
  );
  const targetKey = targetClips.map((clip) => clip.id).join("|");

  useEffect(() => {
    readyClipIdsRef.current = new Set();

    if (targetClips.length === 0) {
      onStatus({
        status: "idle",
        warmedClipIds: [],
        targetClipCount: 0,
        message: "Warmup waiting for playable clips.",
      });
      return;
    }

    onStatus({
      status: "running",
      warmedClipIds: [],
      targetClipCount: targetClips.length,
      message: `Warming ${targetClips.length} upcoming clip(s).`,
    });
  }, [onStatus, targetClips.length, targetKey]);

  const markReady = useCallback(
    (clipId: string) => {
      readyClipIdsRef.current.add(clipId);
      const warmedClipIds = Array.from(readyClipIdsRef.current);
      const status =
        warmedClipIds.length >= targetClips.length ? "ready" : "running";

      onStatus({
        status,
        warmedClipIds,
        targetClipCount: targetClips.length,
        message:
          status === "ready"
            ? "Warmup ready."
            : `Warmed ${warmedClipIds.length}/${targetClips.length} clip(s).`,
      });
    },
    [onStatus, targetClips.length],
  );

  const markError = useCallback(
    (clip: MediaClip) => {
      onStatus({
        status: "error",
        warmedClipIds: Array.from(readyClipIdsRef.current),
        targetClipCount: targetClips.length,
        message: `Warmup failed for ${clip.title}.`,
      });
    },
    [onStatus, targetClips.length],
  );

  return (
    <div className="warmup-preloader" aria-hidden>
      {targetClips.map((clip) => (
        <WarmupVideo
          key={`${clip.id}:${clip.src}`}
          clip={clip}
          onError={markError}
          onReady={markReady}
        />
      ))}
    </div>
  );
}

function WarmupVideo({
  clip,
  onError,
  onReady,
}: {
  clip: MediaClip;
  onError: (clip: MediaClip) => void;
  onReady: (clipId: string) => void;
}) {
  const videoRef = useRef<Array<HTMLVideoElement | null>>([null]);
  const setVideoRef = useCallback((element: HTMLVideoElement | null) => {
    replaceMediaElement(videoRef.current, 0, element);
  }, []);

  return (
    <video
      ref={setVideoRef}
      muted
      playsInline
      preload="auto"
      src={clip.src}
      onCanPlayThrough={() => onReady(clip.id)}
      onError={() => onError(clip)}
    />
  );
}
