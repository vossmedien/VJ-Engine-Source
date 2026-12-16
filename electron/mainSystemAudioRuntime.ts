import { app } from "electron";
import path from "node:path";
import {
  sanitizeBeatClockState,
  type BridgeBeatClockState,
} from "./beatClockBridge";
import { EffectiveBeatClockFallback } from "./effectiveBeatClock";
import { MainSystemBeatClock } from "./mainSystemBeatClock";
import { SystemBeatClockAuthority } from "./systemBeatClockAuthority";
import type { SchedulerTrackContext } from "./playerState";
import {
  SystemAudioHelperController,
  type SystemAudioError,
} from "./systemAudioHelper";

type MainSystemAudioRuntimeOptions = {
  broadcastRemote: () => void;
  broadcastRemoteBeatClock: () => void;
  sendError: (error: SystemAudioError) => void;
  sendFrame: (frame: unknown) => void;
};

export function createMainSystemAudioRuntime(
  options: MainSystemAudioRuntimeOptions,
): {
  bpmForTrackContext: (
    trackContext: SchedulerTrackContext | null,
  ) => number | null;
  current: (
    trackContext: SchedulerTrackContext | null,
  ) => BridgeBeatClockState | null;
  start: () => Promise<{ ok: boolean; error?: string }>;
  stop: () => void;
  stopHelper: () => void;
  update: (candidate: unknown) => void;
} {
  const mainSystemBeatClock = new MainSystemBeatClock();
  const beatClockAuthority = new SystemBeatClockAuthority();
  const effectiveBeatClock = new EffectiveBeatClockFallback();
  let systemAudioHelperController: SystemAudioHelperController | null = null;
  let systemAudioRunning = false;
  let systemAudioStartPromise: Promise<{
    ok: boolean;
    error?: string;
  }> | null = null;

  function getSystemAudioHelperController(): SystemAudioHelperController {
    if (systemAudioHelperController) {
      return systemAudioHelperController;
    }

    systemAudioHelperController = new SystemAudioHelperController({
      resolveHelperPath: resolveSystemAudioHelperPath,
      onFrame: (frame) => {
        beatClockAuthority.updateMain(mainSystemBeatClock.updateFrame(frame));
        options.sendFrame(frame);
      },
      onError: (error) => {
        systemAudioRunning = false;
        beatClockAuthority.forceMain(mainSystemBeatClock.error(error.message));
        options.broadcastRemote();
        options.sendError(error);
      },
    });

    return systemAudioHelperController;
  }

  function resolveSystemAudioHelperPath(): string | null {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, "vj-system-audio-helper");
    }

    return path.join(
      app.getAppPath(),
      "build",
      "native",
      "vj-system-audio-helper",
    );
  }

  function update(candidate: unknown): void {
    const nextState = sanitizeBeatClockState(candidate);

    if (!nextState) {
      return;
    }

    beatClockAuthority.updateRenderer(nextState);
    options.broadcastRemoteBeatClock();
  }

  function start(): Promise<{ ok: boolean; error?: string }> {
    if (systemAudioRunning) {
      return Promise.resolve({ ok: true });
    }

    if (systemAudioStartPromise) {
      return systemAudioStartPromise;
    }

    beatClockAuthority.reset(mainSystemBeatClock.start());
    options.broadcastRemote();
    const startPromise = (async () => {
      const result = await getSystemAudioHelperController().start();
      systemAudioRunning = result.ok;

      if (!result.ok) {
        beatClockAuthority.forceMain(
          mainSystemBeatClock.error(
            result.error ?? "Native system audio helper failed.",
          ),
        );
        options.broadcastRemote();
      }

      return result;
    })();
    systemAudioStartPromise = startPromise;
    void startPromise.finally(() => {
      if (systemAudioStartPromise === startPromise) {
        systemAudioStartPromise = null;
      }
    });
    return startPromise;
  }

  function stop(): void {
    systemAudioRunning = false;
    getSystemAudioHelperController().stop();
    beatClockAuthority.reset(mainSystemBeatClock.stop());
    options.broadcastRemote();
  }

  function stopHelper(): void {
    systemAudioRunning = false;
    systemAudioHelperController?.stop();
  }

  return {
    bpmForTrackContext: (trackContext) =>
      effectiveBeatClock.bpmForTrackContext(
        beatClockAuthority.current(),
        trackContext,
      ),
    current: (trackContext) =>
      effectiveBeatClock.current(beatClockAuthority.current(), trackContext),
    start,
    stop,
    stopHelper,
    update,
  };
}
