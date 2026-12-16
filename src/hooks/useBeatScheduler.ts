import { useEffect, useRef } from "react";
import {
  activeClipForLayer,
  type PlayerCommand,
  type PlayerState,
} from "../lib/player";
import {
  buildLayerPlaybackRates,
  buildVisualSyncFrame,
  computeCrossfadeMs,
  nextSwitchBeat,
  shouldSwitchOnBeat,
  switchIntervalBeatsForClip,
} from "../lib/scheduler";
import type { BeatClockState } from "../lib/beatClock";
import {
  createPlaybackTempoStabilityState,
  hasMaterialTempoChange,
  updatePlaybackTempoStability,
} from "../lib/playbackTempoStability";
import {
  buildTrackBeatFallbackClock,
  createTrackBeatFallbackAnchor,
  needsTrackBeatFallback,
  trackBeatFallbackKey,
  type TrackBeatFallbackAnchor,
} from "../lib/trackBeatFallback";

type UseBeatSchedulerOptions = {
  enabled?: boolean;
  beatClockState: BeatClockState;
  playerState: PlayerState;
  getPlayerState?: () => PlayerState;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
};

const FRAME_DISPATCH_INTERVAL_MS = 90;
const STALE_SCHEDULER_CLOCK_MS = 900;

type PlaybackPlanAnchor = {
  bpm: number | null;
  key: string;
};

export function useBeatScheduler({
  enabled = true,
  beatClockState,
  playerState,
  getPlayerState,
  dispatchPlayerCommand,
}: UseBeatSchedulerOptions): void {
  const playerStateRef = useRef(playerState);
  const getPlayerStateRef = useRef(getPlayerState);
  const beatClockStateRef = useRef(beatClockState);
  const dispatchPlayerCommandRef = useRef(dispatchPlayerCommand);
  const lastFrameAtRef = useRef(0);
  const lastFrameKeyRef = useRef("");
  const playbackPlanAnchorRef = useRef<PlaybackPlanAnchor>({
    bpm: null,
    key: "",
  });
  const playbackTempoStabilityRef = useRef(createPlaybackTempoStabilityState());
  const trackFallbackAnchorRef = useRef<TrackBeatFallbackAnchor | null>(null);
  const lastClockProgressRef = useRef<{
    changedAtMs: number;
    key: string;
  } | null>(null);
  useEffect(() => {
    playerStateRef.current = playerState;
    getPlayerStateRef.current = getPlayerState;
    beatClockStateRef.current = beatClockState;
    dispatchPlayerCommandRef.current = dispatchPlayerCommand;
  }, [beatClockState, dispatchPlayerCommand, getPlayerState, playerState]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const run = () => {
      const currentPlayerState =
        getPlayerStateRef.current?.() ?? playerStateRef.current;
      const currentBeatClockState = beatClockStateRef.current;
      const settings = currentPlayerState.visual.settings;
      const nowMs = performance.now();
      const fallbackKey = trackBeatFallbackKey(
        currentPlayerState.controls.trackContext,
      );
      const progressKey = schedulerClockProgressKey(currentBeatClockState);

      if (lastClockProgressRef.current?.key !== progressKey) {
        lastClockProgressRef.current = { key: progressKey, changedAtMs: nowMs };
      }

      const staleSchedulerClock =
        Boolean(fallbackKey) &&
        currentBeatClockState.mode === "system" &&
        currentBeatClockState.status === "running" &&
        Boolean(currentBeatClockState.bpm) &&
        nowMs - (lastClockProgressRef.current?.changedAtMs ?? nowMs) >=
          STALE_SCHEDULER_CLOCK_MS;
      const fallbackNeeded =
        needsTrackBeatFallback(currentBeatClockState) || staleSchedulerClock;

      if (!fallbackKey || !fallbackNeeded) {
        trackFallbackAnchorRef.current = null;
      } else if (trackFallbackAnchorRef.current?.key !== fallbackKey) {
        trackFallbackAnchorRef.current = createTrackBeatFallbackAnchor({
          beatClock: currentBeatClockState,
          context: currentPlayerState.controls.trackContext,
          key: fallbackKey,
          startedAtMs: nowMs,
        });
      }

      const schedulerBeatClock =
        (trackFallbackAnchorRef.current
          ? buildTrackBeatFallbackClock({
              anchor: trackFallbackAnchorRef.current,
              atMs: nowMs,
              beatClock: currentBeatClockState,
              context: currentPlayerState.controls.trackContext,
              force: staleSchedulerClock,
            })
          : null) ?? currentBeatClockState;
      const frame = buildVisualSyncFrame(schedulerBeatClock, settings, nowMs);
      const activeClip = activeClipForLayer(
        currentPlayerState,
        currentPlayerState.activeLayer,
      );
      const switchIntervalBeats = switchIntervalBeatsForClip(
        activeClip,
        frame.mode === "locked" ? frame.bpm : null,
        settings,
      );
      const nextTempoStability = updatePlaybackTempoStability(
        playbackTempoStabilityRef.current,
        {
          atMs: nowMs,
          bpm: frame.mode === "locked" ? frame.bpm : null,
          contextKey: fallbackKey,
        },
      );
      playbackTempoStabilityRef.current = nextTempoStability;
      const nextPlaybackPlanBpm = nextTempoStability.appliedBpm;
      const nextPlaybackPlanKey = playbackPlanKey(
        currentPlayerState,
        nextPlaybackPlanBpm,
        fallbackKey,
      );
      const refreshPlaybackPlan =
        nextPlaybackPlanKey !== playbackPlanAnchorRef.current.key ||
        hasMaterialTempoChange(
          playbackPlanAnchorRef.current.bpm,
          nextPlaybackPlanBpm,
        );
      const playbackRates = refreshPlaybackPlan
        ? buildLayerPlaybackRates(
            {
              A: activeClipForLayer(currentPlayerState, "A"),
              B: activeClipForLayer(currentPlayerState, "B"),
            },
            nextPlaybackPlanBpm,
            settings,
          )
        : currentPlayerState.visual.layerPlaybackRates;
      const crossfadeMs = computeCrossfadeMs(
        frame.bpm,
        settings.crossfadeBeats,
      );
      const computedSwitchBeat =
        frame.mode === "locked"
          ? nextSwitchBeat(
              frame.beatIndex,
              switchIntervalBeats,
              currentPlayerState.visual.lastSwitchBeat,
            )
          : null;
      const upcomingSwitchBeat = retainEarlierSwitchBeat(
        computedSwitchBeat,
        currentPlayerState.visual.nextSwitchBeat,
        frame.beatIndex,
      );

      if (
        shouldSwitchOnBeat(
          schedulerBeatClock,
          currentPlayerState.visual,
          settings,
          activeClip,
        )
      ) {
        dispatchPlayerCommandRef.current({
          type: "scheduler-switch",
          frame,
          playbackRates,
          crossfadeMs,
          beatIndex: schedulerBeatClock.beatIndex,
          nextSwitchBeat: nextSwitchBeat(
            schedulerBeatClock.beatIndex,
            switchIntervalBeats,
            schedulerBeatClock.beatIndex,
          ),
          reason: schedulerSwitchReason(
            settings.intervalBeats,
            switchIntervalBeats,
          ),
        });
        lastFrameAtRef.current = nowMs;
        lastFrameKeyRef.current = frameKey(frame);
        if (refreshPlaybackPlan) {
          playbackPlanAnchorRef.current = {
            bpm: nextPlaybackPlanBpm,
            key: nextPlaybackPlanKey,
          };
        }
        return;
      }

      const nextFrameKey = frameKey(frame);
      const elapsedMs = nowMs - lastFrameAtRef.current;
      const shouldDispatchFrame =
        schedulerBeatClock.onset ||
        elapsedMs >= FRAME_DISPATCH_INTERVAL_MS ||
        nextFrameKey !== lastFrameKeyRef.current;

      if (!shouldDispatchFrame) {
        return;
      }

      dispatchPlayerCommandRef.current({
        type: "scheduler-frame",
        frame,
        playbackRates,
        crossfadeMs,
        nextSwitchBeat: upcomingSwitchBeat,
        message: schedulerMessage(frame.mode, switchIntervalBeats),
      });
      lastFrameAtRef.current = nowMs;
      lastFrameKeyRef.current = nextFrameKey;
      if (refreshPlaybackPlan) {
        playbackPlanAnchorRef.current = {
          bpm: nextPlaybackPlanBpm,
          key: nextPlaybackPlanKey,
        };
      }
    };

    run();
    const timer = window.setInterval(run, FRAME_DISPATCH_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [enabled]);
}

function retainEarlierSwitchBeat(
  computedSwitchBeat: number | null,
  currentSwitchBeat: number | null,
  beatIndex: number,
): number | null {
  if (computedSwitchBeat === null || currentSwitchBeat === null) {
    return computedSwitchBeat;
  }

  return currentSwitchBeat > beatIndex
    ? Math.min(currentSwitchBeat, computedSwitchBeat)
    : computedSwitchBeat;
}

function playbackPlanKey(
  state: PlayerState,
  bpm: number | null,
  contextKey: string,
): string {
  const settings = state.visual.settings;
  const planSignature = (layer: "A" | "B") => {
    const clip = activeClipForLayer(state, layer);

    return [
      clip?.id ?? "empty",
      clip?.durationSeconds ?? 0,
      clip?.bpm ?? "free",
    ].join("@");
  };

  return [
    planSignature("A"),
    planSignature("B"),
    bpm === null ? "unlocked" : "locked",
    contextKey,
    settings.intervalBeats,
    settings.maxClipLoops,
    settings.minPlaybackRate,
    settings.maxPlaybackRate,
  ].join(":");
}

function schedulerSwitchReason(
  intervalBeats: number,
  switchIntervalBeats: number,
): string {
  if (switchIntervalBeats < intervalBeats) {
    return `Loop-limited ${switchIntervalBeats}-beat switch.`;
  }

  return `Quantized ${intervalBeats}-beat switch.`;
}

function schedulerMessage(
  mode: "idle" | "locked" | "fallback",
  intervalBeats: number,
): string {
  if (mode === "locked") {
    return `Scheduler locked to ${intervalBeats}-beat boundaries.`;
  }

  if (mode === "fallback") {
    return "Low confidence fallback: effects softened, auto-switch held.";
  }

  return "Beat scheduler waiting for clock.";
}

function frameKey(frame: ReturnType<typeof buildVisualSyncFrame>): string {
  return [
    frame.mode,
    frame.beatIndex,
    Math.round(frame.uniforms.pulse * 20),
    Math.round(frame.uniforms.energy * 20),
  ].join(":");
}

function schedulerClockProgressKey(beatClockState: BeatClockState): string {
  return [
    beatClockState.mode,
    beatClockState.status,
    beatClockState.bpm ?? "none",
    beatClockState.beatIndex,
  ].join(":");
}
