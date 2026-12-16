import { useCallback, useEffect, useRef, useState } from "react";
import {
  BeatEstimator,
  SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
  applyBpmLock,
  createInitialBeatClockState,
  normalizeBeatClockSignalState,
  releaseBpmLock,
  resetBeatClockCaptureState,
  setVisualOffset,
  tapTempo,
  type BeatClockState,
  type FrequencyBands,
} from "../lib/beatClock";
import {
  isBlockedCapturePermission,
  openBrowserSystemAudioStream,
  readCapturePermissionStatus,
} from "./systemAudioStream";
import { useQueuedBeatAnalysisFrame } from "./useQueuedBeatAnalysisFrame";
import {
  type AudioInputDevice,
  type AudioRuntime,
  delay,
  type NativeSystemAudioStartState,
  isRecoverableNativeSystemAudioStartError,
  normalizeNativeSystemAudioError,
  permissionDeniedMessage,
  persistBeatClock,
  readFrequencyBands,
  readPersistedBeatClock,
  runSimulatorLoop,
  sameAudioInputDevices,
  stopMediaStream,
  stopRuntime,
  stopSimulator,
  SYSTEM_AUDIO_PERMISSION_TIMEOUT_MS,
  updateAudioFrame,
} from "./beatClockAudio";

export type UseBeatClockResult = {
  state: BeatClockState;
  devices: AudioInputDevice[];
  selectedDeviceId: string;
  setSelectedDeviceId: (deviceId: string) => void;
  refreshDevices: () => Promise<void>;
  startLive: () => Promise<void>;
  startSystemAudio: () => Promise<void>;
  retrySystemAudio: () => Promise<void>;
  startSimulator: () => void;
  stop: () => void;
  tap: () => void;
  toggleLock: () => void;
  setOffset: (offsetMs: number) => void;
};

export function useBeatClock(): UseBeatClockResult {
  const persisted = readPersistedBeatClock();
  const [state, setState] = useState<BeatClockState>(() =>
    createInitialBeatClockState({
      visualOffsetMs: persisted.visualOffsetMs ?? 0,
      locked: persisted.locked ?? false,
      lockBpm: persisted.lockBpm ?? null,
      bpm: persisted.lockBpm ?? null,
      confidence: persisted.locked && persisted.lockBpm ? 1 : 0,
    }),
  );
  const [devices, setDevices] = useState<AudioInputDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const runtimeRef = useRef<AudioRuntime | null>(null);
  const estimatorRef = useRef(new BeatEstimator());
  const tapsRef = useRef<number[]>([]);
  const simulatorTimerRef = useRef<number | null>(null);
  const simulatorStartRef = useRef(0);
  const simulatorNextBeatAtRef = useRef(0);
  const captureStartTokenRef = useRef(0);
  const systemAudioStartPromiseRef = useRef<Promise<void> | null>(null);
  const systemAudioCaptureActiveRef = useRef(false);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      const message = "MediaDevices API is not available in this environment.";
      setState((current) =>
        current.status === "unsupported" && current.message === message
          ? current
          : {
              ...current,
              status: "unsupported",
              message,
            },
      );
      return;
    }

    try {
      const mediaDevices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = mediaDevices
        .filter((device) => device.kind === "audioinput")
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Audio Input ${index + 1}`,
        }));

      setDevices((current) =>
        sameAudioInputDevices(current, audioInputs) ? current : audioInputs,
      );
      setSelectedDeviceId(
        (current) => current || audioInputs[0]?.deviceId || "",
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? `Could not enumerate audio devices: ${error.message}`
          : "Could not enumerate audio devices.";

      setState((current) =>
        current.status === "error" && current.message === message
          ? current
          : {
              ...current,
              status: "error",
              message,
            },
      );
    }
  }, []);

  const applyAnalysisFrame = useCallback(
    (atMs: number, energy: number, bands: FrequencyBands) => {
      setState((current) =>
        updateAudioFrame(current, estimatorRef.current, atMs, energy, bands),
      );
    },
    [],
  );
  const { cancel: cancelQueuedAnalysisFrame, push: pushAnalysisFrame } =
    useQueuedBeatAnalysisFrame(applyAnalysisFrame);

  useEffect(() => {
    persistBeatClock({
      lockBpm: state.lockBpm,
      locked: state.locked,
      visualOffsetMs: state.visualOffsetMs,
    });
  }, [state.lockBpm, state.locked, state.visualOffsetMs]);

  useEffect(() => {
    void refreshDevices();

    return () => {
      cancelQueuedAnalysisFrame();
      stopRuntime(runtimeRef.current);
      stopSimulator(simulatorTimerRef.current);
    };
  }, [cancelQueuedAnalysisFrame, refreshDevices]);

  const stop = useCallback(() => {
    systemAudioCaptureActiveRef.current = false;
    captureStartTokenRef.current += 1;
    cancelQueuedAnalysisFrame();
    stopRuntime(runtimeRef.current);
    stopSimulator(simulatorTimerRef.current);
    runtimeRef.current = null;
    simulatorTimerRef.current = null;
    estimatorRef.current.reset();
    setState((current) => ({
      ...resetBeatClockCaptureState(current),
      mode: "idle",
      status: "idle",
      message: "Audio engine stopped.",
    }));
  }, [cancelQueuedAnalysisFrame]);

  const pollAnalyser = useCallback(
    (analyser: AnalyserNode, runtime: AudioRuntime) => {
      const timeData = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(timeData);

      let sum = 0;

      for (const sample of timeData) {
        sum += sample * sample;
      }

      pushAnalysisFrame(
        performance.now(),
        Math.sqrt(sum / timeData.length),
        readFrequencyBands(analyser),
      );

      runtime.rafId = window.requestAnimationFrame(() =>
        pollAnalyser(analyser, runtime),
      );
    },
    [pushAnalysisFrame],
  );

  const startAudioCapture = useCallback(
    async ({
      mode,
      startingMessage,
      runningMessage,
      unavailableMessage,
      openStream,
    }: {
      mode: "live" | "system";
      startingMessage: string;
      runningMessage: string;
      unavailableMessage: string;
      openStream: () => Promise<MediaStream>;
    }) => {
      if (!navigator.mediaDevices) {
        setState((current) => ({
          ...current,
          status: "unsupported",
          message: unavailableMessage,
        }));
        return;
      }

      const AudioContextConstructor =
        window.AudioContext || window.webkitAudioContext;

      if (!AudioContextConstructor) {
        setState((current) => ({
          ...current,
          status: "unsupported",
          message: "Web Audio API is not available in this environment.",
        }));
        return;
      }

      stop();
      systemAudioCaptureActiveRef.current = mode === "system";
      estimatorRef.current.reset();
      setState((current) => ({
        ...resetBeatClockCaptureState(current),
        mode,
        status: "starting",
        message: startingMessage,
      }));

      const captureStartToken = captureStartTokenRef.current + 1;
      captureStartTokenRef.current = captureStartToken;
      let permissionTimerId: number | undefined;

      if (mode === "system") {
        permissionTimerId = window.setTimeout(() => {
          if (captureStartTokenRef.current !== captureStartToken) {
            return;
          }

          setState((current) =>
            current.mode === "system" && current.status === "starting"
              ? {
                  ...current,
                  status: "permission-denied",
                  message: "System audio permission still pending.",
                }
              : current,
          );
        }, SYSTEM_AUDIO_PERMISSION_TIMEOUT_MS);
      }

      try {
        const stream = await openStream();

        if (permissionTimerId) {
          window.clearTimeout(permissionTimerId);
        }

        if (captureStartTokenRef.current !== captureStartToken) {
          stopMediaStream(stream);
          return;
        }

        if (stream.getAudioTracks().length === 0) {
          throw new Error("Audio capture returned no audio track.");
        }

        const context = new AudioContextConstructor({
          latencyHint: "interactive",
        });
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.62;

        const source = context.createMediaStreamSource(stream);
        const silence = context.createGain();
        silence.gain.value = 0;
        source.connect(analyser);
        analyser.connect(silence);
        silence.connect(context.destination);

        const runtime: AudioRuntime = {
          stream,
          context,
          analyser,
          silence,
        };

        await context.resume().catch(() => undefined);
        runtime.rafId = window.requestAnimationFrame(() =>
          pollAnalyser(analyser, runtime),
        );

        try {
          await context.audioWorklet.addModule("/audio/beat-worklet.js");
          const worklet = new AudioWorkletNode(
            context,
            "beat-worklet-processor",
          );
          source.connect(worklet);
          worklet.connect(silence);
          runtime.worklet = worklet;
        } catch {
          // The analyser polling path above is authoritative; the worklet is
          // only a keep-alive aid for runtimes that throttle unrendered graphs.
        }

        runtimeRef.current = runtime;
        setState((current) =>
          normalizeBeatClockSignalState({
            ...resetBeatClockCaptureState(current),
            mode,
            status: "running",
            message: runningMessage,
          }),
        );

        if (mode === "system") {
          runtime.silentTimerId = window.setTimeout(() => {
            setState((current) =>
              current.mode === "system" &&
              current.status === "running" &&
              current.energy < 0.002
                ? {
                    ...current,
                    message: SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
                  }
                : current,
            );
          }, 3200);
        }

        await refreshDevices();
      } catch (error) {
        if (permissionTimerId) {
          window.clearTimeout(permissionTimerId);
        }

        if (captureStartTokenRef.current !== captureStartToken) {
          return;
        }

        const permissionDenied =
          error instanceof DOMException && error.name === "NotAllowedError";
        setState((current) => ({
          ...current,
          mode,
          status: permissionDenied ? "permission-denied" : "error",
          message: permissionDenied
            ? permissionDeniedMessage(mode)
            : error instanceof Error
              ? error.message
              : String(error),
        }));
      }
    },
    [pollAnalyser, refreshDevices, stop],
  );

  const startSimulator = useCallback(() => {
    stop();
    estimatorRef.current.reset();
    simulatorStartRef.current = performance.now();
    simulatorNextBeatAtRef.current = simulatorStartRef.current;

    setState((current) => ({
      ...current,
      mode: "simulator",
      status: "running",
      bpm: 124,
      confidence: 1,
      message: "Simulator running at 124 BPM.",
    }));

    simulatorTimerRef.current = runSimulatorLoop({
      nextBeatAtRef: simulatorNextBeatAtRef,
      push: pushAnalysisFrame,
      startAtRef: simulatorStartRef,
    });
  }, [pushAnalysisFrame, stop]);

  const startLive = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      await startAudioCapture({
        mode: "live",
        startingMessage: "Requesting audio input permission.",
        runningMessage: "Live audio capture running.",
        unavailableMessage:
          "Live audio capture is not available in this environment.",
        openStream: async () => {
          throw new Error(
            "Live audio capture is not available in this environment.",
          );
        },
      });
      return;
    }

    await startAudioCapture({
      mode: "live",
      startingMessage: "Requesting audio input permission.",
      runningMessage: "Live audio capture running.",
      unavailableMessage:
        "Live audio capture is not available in this environment.",
      openStream: () =>
        navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: selectedDeviceId
              ? { exact: selectedDeviceId }
              : undefined,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          video: false,
        }),
    });
  }, [selectedDeviceId, startAudioCapture]);

  const startNativeSystemAudioCapture = useCallback(
    async (attempt = 0): Promise<NativeSystemAudioStartState> => {
      if (
        !window.vjEngine?.startNativeSystemAudio ||
        !window.vjEngine?.onNativeSystemAudioFrame ||
        !window.vjEngine?.onNativeSystemAudioError
      ) {
        return "unavailable";
      }

      stop();
      systemAudioCaptureActiveRef.current = true;
      estimatorRef.current.reset();
      setState((current) => ({
        ...resetBeatClockCaptureState(current),
        mode: "system",
        status: "starting",
        message: "Requesting system audio permission.",
      }));

      const captureStartToken = captureStartTokenRef.current + 1;
      captureStartTokenRef.current = captureStartToken;
      const unsubscribeFrame = window.vjEngine.onNativeSystemAudioFrame(
        (frame) => {
          if (captureStartTokenRef.current !== captureStartToken) {
            return;
          }

          pushAnalysisFrame(performance.now(), frame.energy, frame.bands);
        },
      );
      const unsubscribeError = window.vjEngine.onNativeSystemAudioError(
        (error) => {
          if (captureStartTokenRef.current !== captureStartToken) {
            return;
          }

          systemAudioCaptureActiveRef.current = false;
          setState((current) => ({
            ...current,
            mode: "system",
            status: "error",
            message: normalizeNativeSystemAudioError(error.message),
          }));
        },
      );
      const stopNative = () => {
        unsubscribeFrame();
        unsubscribeError();
        void window.vjEngine?.stopNativeSystemAudio();
      };

      runtimeRef.current = { stopNative };

      const result = await window.vjEngine.startNativeSystemAudio();

      if (captureStartTokenRef.current !== captureStartToken) {
        stopNative();
        return "handled";
      }

      if (!result.ok) {
        systemAudioCaptureActiveRef.current = false;
        stopNative();
        runtimeRef.current = null;
        if (
          attempt === 0 &&
          isRecoverableNativeSystemAudioStartError(result.error)
        ) {
          setState((current) => ({
            ...current,
            mode: "system",
            status: "starting",
            message: "Requesting system audio permission.",
          }));
          await delay(650);
          return startNativeSystemAudioCapture(1);
        }

        setState((current) => ({
          ...current,
          mode: "system",
          status: "error",
          message: normalizeNativeSystemAudioError(result.error),
        }));
        return "handled";
      }

      const runtime: AudioRuntime = { stopNative };
      runtime.silentTimerId = window.setTimeout(() => {
        setState((current) =>
          current.mode === "system" &&
          current.status === "running" &&
          current.energy < 0.002
            ? {
                ...current,
                message: SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
              }
            : current,
        );
      }, 3200);
      runtimeRef.current = runtime;
      setState((current) =>
        normalizeBeatClockSignalState({
          ...resetBeatClockCaptureState(current),
          mode: "system",
          status: "running",
          message: "System audio capture running.",
        }),
      );

      return "handled";
    },
    [pushAnalysisFrame, stop],
  );

  const startSystemAudio = useCallback(async () => {
    if (systemAudioStartPromiseRef.current) {
      return systemAudioStartPromiseRef.current;
    }

    if (systemAudioCaptureActiveRef.current) {
      return;
    }

    const startPromise = (async () => {
      if ((await startNativeSystemAudioCapture()) === "handled") {
        return;
      }

      const unavailableMessage =
        "System audio capture is not available in this environment.";
      const permissionStatus = await readCapturePermissionStatus();

      if (isBlockedCapturePermission(permissionStatus?.screen)) {
        stop();
        setState((current) => ({
          ...current,
          mode: "system",
          status: "permission-denied",
          message: "System audio permission denied.",
        }));
        return;
      }

      await startAudioCapture({
        mode: "system",
        startingMessage: "Requesting system audio permission.",
        runningMessage: "System audio capture running.",
        unavailableMessage,
        openStream: () => openBrowserSystemAudioStream(unavailableMessage),
      });
    })();

    systemAudioStartPromiseRef.current = startPromise;

    try {
      await startPromise;
    } finally {
      if (systemAudioStartPromiseRef.current === startPromise) {
        systemAudioStartPromiseRef.current = null;
      }
    }
  }, [startAudioCapture, startNativeSystemAudioCapture, stop]);

  const retrySystemAudio = useCallback(async () => {
    stop();
    await window.vjEngine?.stopNativeSystemAudio?.();
    await startSystemAudio();
  }, [startSystemAudio, stop]);

  const tap = useCallback(() => {
    const nextTaps = [...tapsRef.current, performance.now()];
    const result = tapTempo(nextTaps);
    tapsRef.current = result.taps;

    setState((current) => ({
      ...current,
      bpm: result.bpm ?? current.bpm,
      tapBpm: result.bpm ?? current.tapBpm,
      confidence: Math.max(current.confidence, result.confidence),
      message: result.bpm
        ? `Tap tempo ${result.bpm} BPM.`
        : "Tap again to estimate BPM.",
    }));
  }, []);

  const toggleLock = useCallback(() => {
    setState((current) =>
      current.locked ? releaseBpmLock(current) : applyBpmLock(current, null),
    );
  }, []);

  const setOffset = useCallback((offsetMs: number) => {
    setState((current) => setVisualOffset(current, offsetMs));
  }, []);

  return {
    state,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    refreshDevices,
    startLive,
    startSystemAudio,
    retrySystemAudio,
    startSimulator,
    stop,
    tap,
    toggleLock,
    setOffset,
  };
}
