import { OperatorPreview } from "./LaunchGuide";
import {
  videoSlotIndexes,
  type VideoSlotIndex,
  videoPreloadMode,
  videoSlotClassName,
  pauseVideoSlots,
  resetVideoSlots,
  unloadVideoSlots,
  setVideoTime,
  clearBlendTimer,
  clearLoopMonitor,
} from "./VideoStageSlots";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  activeClipForLayer,
  type LayerKey,
  type PlayerState,
} from "../lib/player";
import {
  createClipLoopGuardState,
  updateClipLoopGuard,
} from "../lib/clipLoopGuard";
import { shouldStartSoftLoop } from "../lib/softLoop";
import {
  createVideoPlaybackHealthState,
  updateVideoPlaybackHealth,
} from "../lib/videoPlaybackHealth";
import { replaceMediaElement } from "../lib/mediaElementLifecycle";
import { readyAwareLayerOpacities } from "../lib/videoTransition";
import { translateRuntimeText, type Messages } from "../i18n";
import {
  clipPlaybackStartSeconds,
  clipPlaybackTiming,
  playVideo,
  syncVideoPlaybackRate,
} from "./VideoStagePlayback";
import { createVideoStageStyle } from "./VideoStageStyle";

type VideoStageProps = {
  state: PlayerState;
  messages: Messages;
  loopGuardEnabled?: boolean;
  outputMode?: boolean;
  onLayerError?: (layer: LayerKey, message: string) => void;
  onLoopLimit?: (layer: LayerKey, clipId: string) => void;
};

const layerOrder: LayerKey[] = ["A", "B"];
const CROSSFADE_PAUSE_BUFFER_MS = 160;
const LOOP_BLEND_MS = 260;
const LOOP_MONITOR_INTERVAL_MS = 80;
const VISIBLE_LAYER_EPSILON = 0.001;

export function VideoStage({
  state,
  messages,
  loopGuardEnabled = true,
  outputMode = false,
  onLayerError,
  onLoopLimit,
}: VideoStageProps) {
  const [readyClipIds, setReadyClipIds] = useState<
    Record<LayerKey, string | null>
  >({ A: null, B: null });
  const stageStyle = createVideoStageStyle(state, outputMode, LOOP_BLEND_MS);
  const clipIds = {
    A: state.layers.A.clipId,
    B: state.layers.B.clipId,
  };
  const showOperatorPlaceholder = !outputMode && !clipIds.A && !clipIds.B;
  const layerOpacities = readyAwareLayerOpacities({
    crossfade: state.crossfade,
    clipIds,
    readyClipIds,
  });
  const handleLayerReadyChange = useCallback(
    (layer: LayerKey, clipId: string, ready: boolean) => {
      setReadyClipIds((current) => {
        const nextClipId = ready
          ? clipId
          : current[layer] === clipId
            ? null
            : current[layer];

        return nextClipId === current[layer]
          ? current
          : { ...current, [layer]: nextClipId };
      });
    },
    [],
  );

  return (
    <div
      className={
        outputMode
          ? `video-stage output-stage scheduler-${state.visual.status}${
              state.controls.blackout ? " blackout-active" : ""
            }`
          : `video-stage scheduler-${state.visual.status}${
              state.controls.blackout ? " blackout-active" : ""
            }`
      }
      style={stageStyle}
    >
      {layerOrder.map((layer) => {
        const layerClip = activeClipForLayer(state, layer);

        return (
          <VideoLayer
            key={`${layer}:${layerClip?.id ?? "empty"}:${layerClip?.src ?? ""}`}
            fadeOutDelayMs={state.visual.crossfadeMs}
            layer={layer}
            opacity={layerOpacities[layer]}
            playing={state.playing}
            loopGuardEnabled={loopGuardEnabled}
            softLoopEnabled={!outputMode}
            playbackRate={state.visual.layerPlaybackRates[layer]}
            state={state}
            visible={layerOpacities[layer] > VISIBLE_LAYER_EPSILON}
            messages={messages}
            onLayerError={onLayerError}
            onReadyChange={handleLayerReadyChange}
            onLoopLimit={onLoopLimit}
          />
        );
      })}
      {showOperatorPlaceholder ? <OperatorPreview messages={messages} /> : null}
      <div className="stage-beat-overlay" aria-hidden />
      <div className="stage-effect-overlay" aria-hidden />
      <div className="stage-blackout" aria-hidden />
      <div className="stage-hud" aria-hidden={outputMode}>
        <span>Layer {state.activeLayer}</span>
        <span>{Math.round(state.crossfade * 100)}%</span>
      </div>
    </div>
  );
}

function VideoLayer({
  fadeOutDelayMs,
  layer,
  opacity,
  playing,
  loopGuardEnabled,
  softLoopEnabled,
  playbackRate,
  state,
  visible,
  messages,
  onLayerError,
  onReadyChange,
  onLoopLimit,
}: {
  fadeOutDelayMs: number;
  layer: LayerKey;
  opacity: number;
  playing: boolean;
  loopGuardEnabled: boolean;
  softLoopEnabled: boolean;
  playbackRate: number;
  state: PlayerState;
  visible: boolean;
  messages: Messages;
  onLayerError?: (layer: LayerKey, message: string) => void;
  onReadyChange: (layer: LayerKey, clipId: string, ready: boolean) => void;
  onLoopLimit?: (layer: LayerKey, clipId: string) => void;
}) {
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([null, null]);
  const reportedErrorRef = useRef<string | null>(null);
  const loopGuardRef = useRef(createClipLoopGuardState(""));
  const playbackHealthRef = useRef(createVideoPlaybackHealthState(""));
  const playbackRateRef = useRef(1);
  const activeSlotRef = useRef<VideoSlotIndex>(0);
  const blendSlotRef = useRef<VideoSlotIndex | null>(null);
  const blendTimerRef = useRef<number | null>(null);
  const loadRequestedRef = useRef(false);
  const wasVisibleRef = useRef(false);
  const loopMonitorTimerRef = useRef<number | null>(null);
  const [activeSlot, setActiveSlot] = useState<VideoSlotIndex>(0);
  const [blendSlot, setBlendSlot] = useState<VideoSlotIndex | null>(null);
  const renderedSlotIndexes = softLoopEnabled
    ? videoSlotIndexes
    : ([0] as const);
  const videoRefCallbacks = useMemo(
    () =>
      videoSlotIndexes.map((slot) => (element: HTMLVideoElement | null) => {
        replaceMediaElement(videoRefs.current, slot, element);
      }),
    [],
  );
  const clip = activeClipForLayer(state, layer);
  const clipId = clip?.id ?? null;
  const hasClip = Boolean(clip);
  const layerState = state.layers[layer];
  const isActiveLayer = state.activeLayer === layer;
  const isLoopGuardActive =
    loopGuardEnabled &&
    state.visual.settings.enabled &&
    state.playing &&
    isActiveLayer &&
    visible;

  useEffect(() => {
    return () => {
      clearBlendTimer(blendTimerRef);
      clearLoopMonitor(loopMonitorTimerRef);
      unloadVideoSlots(videoRefs);
    };
  }, []);

  useEffect(() => {
    reportedErrorRef.current = null;
    loopGuardRef.current = createClipLoopGuardState(clipId ?? "");
    playbackHealthRef.current = createVideoPlaybackHealthState(clipId ?? "");
    activeSlotRef.current = 0;
    blendSlotRef.current = null;
    loadRequestedRef.current = false;
    clearBlendTimer(blendTimerRef);
    resetVideoSlots(videoRefs.current);

    if (clipId) {
      onReadyChange(layer, clipId, false);
    }
  }, [clipId, clip?.src, layer, onReadyChange]);

  const reportLayerError = useCallback(
    (message: string) => {
      const errorKey = `${layer}:${clip?.src ?? "empty"}`;

      if (reportedErrorRef.current === errorKey) {
        return;
      }

      reportedErrorRef.current = errorKey;
      onLayerError?.(layer, message);
    },
    [clip?.src, layer, onLayerError],
  );

  const ensureVideoStartsAtSegment = useCallback(
    (video: HTMLVideoElement) => {
      const startSeconds = clipPlaybackStartSeconds(clip);

      if (startSeconds <= 0 || video.currentTime >= startSeconds - 0.05) {
        return;
      }

      setVideoTime(video, startSeconds);
    },
    [clip],
  );

  const requestPlayback = useCallback(() => {
    const video = videoRefs.current[activeSlotRef.current];

    if (!video || !playing || !visible) {
      return;
    }

    ensureVideoStartsAtSegment(video);
    syncVideoPlaybackRate(video, playbackRateRef.current);

    if (
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA &&
      !loadRequestedRef.current
    ) {
      loadRequestedRef.current = true;
      video.load();
    }

    playVideo(video, playing, reportLayerError);
  }, [ensureVideoStartsAtSegment, playing, reportLayerError, visible]);

  useEffect(() => {
    playbackRateRef.current = Number.isFinite(playbackRate) ? playbackRate : 1;

    for (const video of videoRefs.current) {
      if (video) {
        syncVideoPlaybackRate(video, playbackRateRef.current);
      }
    }
  }, [playbackRate]);

  const startSoftLoop = useCallback(() => {
    if (
      !softLoopEnabled ||
      !playing ||
      !visible ||
      !isActiveLayer ||
      blendSlotRef.current !== null
    ) {
      return false;
    }

    const currentSlot = activeSlotRef.current;
    const nextSlot = currentSlot === 0 ? 1 : 0;
    const outgoingVideo = videoRefs.current[currentSlot];
    const incomingVideo = videoRefs.current[nextSlot];

    if (!outgoingVideo || !incomingVideo) {
      return false;
    }

    setVideoTime(incomingVideo, clipPlaybackStartSeconds(clip));
    syncVideoPlaybackRate(incomingVideo, playbackRateRef.current);
    playVideo(incomingVideo, playing, reportLayerError);
    blendSlotRef.current = nextSlot;
    setBlendSlot(nextSlot);
    clearBlendTimer(blendTimerRef);
    blendTimerRef.current = window.setTimeout(() => {
      activeSlotRef.current = nextSlot;
      blendSlotRef.current = null;
      setActiveSlot(nextSlot);
      setBlendSlot(null);
      outgoingVideo.pause();
      setVideoTime(outgoingVideo, clipPlaybackStartSeconds(clip));
    }, LOOP_BLEND_MS);

    return true;
  }, [
    clip,
    isActiveLayer,
    playing,
    reportLayerError,
    softLoopEnabled,
    visible,
  ]);

  const restartActiveVideo = useCallback(() => {
    const video = videoRefs.current[activeSlotRef.current];

    if (!video) {
      return;
    }

    setVideoTime(video, clipPlaybackStartSeconds(clip));
    requestPlayback();
  }, [clip, requestPlayback]);

  const updateLoopGuard = useCallback(
    (video: HTMLVideoElement): boolean => {
      if (video !== videoRefs.current[activeSlotRef.current]) {
        return false;
      }

      if (!video || !clip) {
        return false;
      }

      const timing = clipPlaybackTiming(clip, video.duration);
      const currentTimeSeconds = Math.max(
        0,
        video.currentTime - timing.startSeconds,
      );
      const result = updateClipLoopGuard(loopGuardRef.current, {
        clipId: clip.id,
        currentTimeSeconds,
        durationSeconds: timing.durationSeconds,
        enabled: isLoopGuardActive,
        maxLoops: state.visual.settings.maxClipLoops,
      });

      loopGuardRef.current = result.state;

      if (result.shouldAdvance) {
        onLoopLimit?.(layer, clip.id);
        return true;
      }

      if (
        shouldStartSoftLoop({
          currentTimeSeconds,
          durationSeconds: timing.durationSeconds,
        }) ||
        video.currentTime >= timing.endSeconds
      ) {
        const startedSoftLoop = startSoftLoop();

        if (
          !startedSoftLoop &&
          !softLoopEnabled &&
          video.currentTime >= timing.endSeconds
        ) {
          setVideoTime(video, timing.startSeconds);
          syncVideoPlaybackRate(video, playbackRateRef.current);
          playVideo(video, playing, reportLayerError);
        }
      }

      return false;
    },
    [
      clip,
      isLoopGuardActive,
      layer,
      onLoopLimit,
      playing,
      reportLayerError,
      softLoopEnabled,
      startSoftLoop,
      state.visual.settings.maxClipLoops,
    ],
  );

  const handleVideoEnded = useCallback(
    (video: HTMLVideoElement) => {
      if (!isActiveLayer) {
        return;
      }

      if (updateLoopGuard(video)) {
        return;
      }

      if (!startSoftLoop()) {
        restartActiveVideo();
      }
    },
    [isActiveLayer, restartActiveVideo, startSoftLoop, updateLoopGuard],
  );

  useEffect(() => {
    clearLoopMonitor(loopMonitorTimerRef);

    if (!hasClip || layerState.status === "error" || !playing || !visible) {
      return;
    }

    let cancelled = false;
    const tick = () => {
      if (cancelled) {
        return;
      }

      const atMs = performance.now();
      const video = videoRefs.current[activeSlotRef.current];

      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const healthResult = updateVideoPlaybackHealth(
          playbackHealthRef.current,
          {
            atMs,
            clipId: clip?.id ?? "",
            currentTimeSeconds: video.currentTime,
            paused: video.paused,
            playing,
            readyState: video.readyState,
            seeking: video.seeking,
            visible,
          },
        );
        playbackHealthRef.current = healthResult.state;

        if (healthResult.action === "reload") {
          video.load();
          ensureVideoStartsAtSegment(video);
          syncVideoPlaybackRate(video, playbackRateRef.current);
          playVideo(video, playing, reportLayerError);
        } else if (healthResult.action === "resume") {
          syncVideoPlaybackRate(video, playbackRateRef.current);
          playVideo(video, playing, reportLayerError);
        }

        if (!video.paused) {
          updateLoopGuard(video);
        }
      }
    };

    tick();
    loopMonitorTimerRef.current = window.setInterval(
      tick,
      LOOP_MONITOR_INTERVAL_MS,
    );

    return () => {
      cancelled = true;
      clearLoopMonitor(loopMonitorTimerRef);
    };
  }, [
    clip?.id,
    ensureVideoStartsAtSegment,
    hasClip,
    layerState.status,
    playing,
    reportLayerError,
    updateLoopGuard,
    visible,
  ]);

  useEffect(() => {
    const activeVideo = videoRefs.current[activeSlotRef.current];

    if (activeVideo) {
      ensureVideoStartsAtSegment(activeVideo);
      syncVideoPlaybackRate(activeVideo, playbackRateRef.current);
    }
  }, [clip?.src, ensureVideoStartsAtSegment]);

  useEffect(() => {
    if (layerState.status === "error" || !playing) {
      wasVisibleRef.current = false;
      pauseVideoSlots(videoRefs.current);
      return;
    }

    if (visible) {
      wasVisibleRef.current = true;
      requestPlayback();
      return;
    }

    if (!wasVisibleRef.current) {
      pauseVideoSlots(videoRefs.current);
      return;
    }

    wasVisibleRef.current = false;
    const pauseTimer = window.setTimeout(
      () => {
        pauseVideoSlots(videoRefs.current);
      },
      Math.max(0, fadeOutDelayMs) + CROSSFADE_PAUSE_BUFFER_MS,
    );

    return () => window.clearTimeout(pauseTimer);
  }, [
    clip?.src,
    fadeOutDelayMs,
    layerState.status,
    playing,
    requestPlayback,
    visible,
  ]);

  if (!clip) {
    return null;
  }

  return (
    <div
      className={`video-layer video-layer-${layer.toLowerCase()}`}
      style={{ opacity }}
    >
      {renderedSlotIndexes.map((slot) => (
        <video
          ref={videoRefCallbacks[slot]}
          className={videoSlotClassName(slot, activeSlot, blendSlot)}
          key={`${clip.src}:${slot}`}
          src={clip.src}
          poster={clip.posterSrc}
          muted
          autoPlay={playing && visible && slot === activeSlot}
          playsInline
          preload={videoPreloadMode(slot, activeSlot, visible)}
          onCanPlay={() => {
            if (slot === activeSlotRef.current) {
              const video = videoRefs.current[slot];

              if (video) {
                ensureVideoStartsAtSegment(video);
              }

              requestPlayback();
            }
          }}
          onLoadedData={() => {
            if (slot === activeSlotRef.current) {
              loadRequestedRef.current = false;
              onReadyChange(layer, clip.id, true);
              requestPlayback();
            }
          }}
          onEnded={(event) => handleVideoEnded(event.currentTarget)}
          onTimeUpdate={(event) => updateLoopGuard(event.currentTarget)}
          onError={() => {
            if (layerState.status !== "error") {
              onReadyChange(layer, clip.id, false);
              reportLayerError(`Could not load ${clip.title}.`);
            }
          }}
        />
      ))}
      {layerState.status === "error" ? (
        <div className="video-error">
          <strong>Layer {layer}</strong>
          <span>{translateRuntimeText(layerState.error, messages)}</span>
        </div>
      ) : null}
    </div>
  );
}
