import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { DisplayInfo } from "./components/ControlApp";
import { useBeatClock } from "./hooks/useBeatClock";
import { createBeatClockRealtimeStore } from "./hooks/useBeatClockRealtimeStore";
import { useEffectiveBeatClock } from "./hooks/useEffectiveBeatClock";
import { useBeatScheduler } from "./hooks/useBeatScheduler";
import { useReactCommitProbe } from "./hooks/useReactCommitProbe";
import { useThrottledBeatClockView } from "./hooks/useThrottledBeatClockView";
import {
  hasMediaClipArrayShape,
  useElectronLibrarySubscription,
} from "./hooks/useElectronLibrarySubscription";
import {
  messages,
  persistLocale,
  readInitialLocale,
  type Locale,
} from "./i18n";
import {
  createInitialPlayerState,
  hasPlayerStateShape,
  reducePlayerState,
  type MediaClip,
  type PlayerCommand,
  type PlayerState,
} from "./lib/player";
import { createPlayerRealtimeStore } from "./lib/playerRealtimeStore";
import { reconcileMediaClips } from "./lib/mediaClipReconciliation";
import { outputPlaybackSignature } from "./lib/outputPlaybackState";
import { dismissPlaylistPreviews } from "./lib/previewShortcuts";
import { shouldOwnBeatClockRoute } from "./lib/beatClockRoute";
import {
  getRendererRuntimeStatus,
  hasRuntimePathShape,
  type RuntimeStatus,
} from "./lib/runtime";

const ControlApp = lazy(() =>
  import("./components/ControlApp").then(({ ControlApp: Component }) => ({
    default: Component,
  })),
);
const OutputApp = lazy(() =>
  import("./components/OutputApp").then(({ OutputApp: Component }) => ({
    default: Component,
  })),
);
const RemoteApp = lazy(() =>
  import("./components/RemoteApp").then(({ RemoteApp: Component }) => ({
    default: Component,
  })),
);
const UploadApp = lazy(() =>
  import("./components/UploadApp").then(({ UploadApp: Component }) => ({
    default: Component,
  })),
);

const fallbackDisplays: DisplayInfo[] = [
  {
    id: 0,
    label: "Browser Preview",
    width: 1280,
    height: 720,
    x: 0,
    y: 0,
    primary: true,
  },
];

export function App() {
  useReactCommitProbe("app-root");
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus>(() =>
    getRendererRuntimeStatus(),
  );
  const [playerState, setPlayerState] = useState<PlayerState>(() =>
    createInitialPlayerState([]),
  );
  const playerStateRuntimeRef = useRef(playerState);
  const [playerRealtimeStore] = useState(() =>
    createPlayerRealtimeStore(playerState),
  );
  const [libraryClips, setLibraryClips] = useState<MediaClip[]>([]);
  const [displays, setDisplays] = useState<DisplayInfo[]>(fallbackDisplays);
  const [selectedDisplayId, setSelectedDisplayId] = useState<number>(
    fallbackDisplays[0].id,
  );
  const [route, setRoute] = useState(() => currentRoute());
  const [locale, setLocale] = useState<Locale>(() => readInitialLocale());
  const [remoteStatus, setRemoteStatus] = useState<RemoteStatus | null>(null);
  const [buildProvenance, setBuildProvenance] =
    useState<BuildProvenance | null>(null);
  const outputStateSignatureRef = useRef("");
  useElectronLibrarySubscription(setLibraryClips);
  const beatClock = useBeatClock();
  const [beatClockRealtimeStore] = useState(() =>
    createBeatClockRealtimeStore(beatClock),
  );
  const {
    setOffset,
    startLive,
    startSimulator,
    startSystemAudio,
    stop,
    tap,
    toggleLock,
  } = beatClock;
  const t = messages[locale];
  const isOutputRoute = route === "/output";
  const isRemoteRoute = route === "/remote";
  const isUploadRoute = route === "/upload";
  const ownsBeatClock = shouldOwnBeatClockRoute(
    route,
    Boolean(window.vjEngine),
  );
  const effectiveBeatClockState = useEffectiveBeatClock(
    beatClock.state,
    playerState.controls.trackContext,
  );
  const controlBeatClock = useThrottledBeatClockView({
    ...beatClock,
    state: effectiveBeatClockState,
  });
  const applyPlayerState = useCallback(
    (nextState: PlayerState, render = true) => {
      playerStateRuntimeRef.current = nextState;
      if (!render) {
        playerRealtimeStore.set(nextState);
        return;
      }
      flushSync(() => {
        playerRealtimeStore.set(nextState);
        setPlayerState(nextState);
      });
    },
    [playerRealtimeStore],
  );
  const getCurrentPlayerState = useCallback(
    () => playerStateRuntimeRef.current,
    [],
  );

  useLayoutEffect(() => {
    beatClockRealtimeStore.set(beatClock);
  }, [beatClock, beatClockRealtimeStore]);

  useEffect(() => {
    const handleHashChange = () => {
      setRoute(currentRoute());
    };

    window.addEventListener("hashchange", handleHashChange);

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  useEffect(
    () =>
      window.vjEngine?.onClosePreviewShortcut(() => {
        dismissPlaylistPreviews();
      }),
    [],
  );

  useEffect(() => {
    let ignore = false;

    async function loadElectronState() {
      if (!window.vjEngine) {
        setRuntimeStatus(getRendererRuntimeStatus());
        return;
      }

      try {
        const [
          paths,
          electronPlayerState,
          electronDisplays,
          electronRemote,
          electronLibraryClips,
          electronBuildProvenance,
        ] = await Promise.all([
          window.vjEngine.getRuntimePaths(),
          window.vjEngine.getPlayerState(),
          window.vjEngine.getDisplays(),
          window.vjEngine.getRemoteStatus(),
          window.vjEngine.listLibraryAssets(),
          window.vjEngine.getBuildProvenance(),
        ]);

        if (ignore) {
          return;
        }

        setRuntimeStatus({
          mode: hasRuntimePathShape(paths) ? "electron" : "unavailable",
          paths,
          versions: window.vjEngine.versions,
        });

        if (hasPlayerStateShape(electronPlayerState)) {
          if (isOutputRoute) {
            outputStateSignatureRef.current =
              outputPlaybackSignature(electronPlayerState);
          }
          applyPlayerState(electronPlayerState);
          setLibraryClips(
            hasMediaClipArrayShape(electronLibraryClips)
              ? electronLibraryClips
              : electronPlayerState.playlist,
          );
        }

        if (Array.isArray(electronDisplays) && electronDisplays.length > 0) {
          setDisplays(electronDisplays);
          setSelectedDisplayId(electronDisplays[0].id);
        }

        setRemoteStatus(electronRemote);
        setBuildProvenance(electronBuildProvenance);
      } catch (error) {
        if (!ignore) {
          setRuntimeStatus({
            mode: "unavailable",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    const unsubscribe = window.vjEngine?.onPlayerState((nextState, update) => {
      if (hasPlayerStateShape(nextState)) {
        if (isOutputRoute) {
          const signature = outputPlaybackSignature(nextState);

          if (signature === outputStateSignatureRef.current) {
            applyPlayerState(nextState, false);
            return;
          }
          outputStateSignatureRef.current = signature;
          applyPlayerState(nextState);
          return;
        }
        if (update?.kind === "delta") {
          applyPlayerState(nextState, false);
          return;
        }
        applyPlayerState(nextState);
      }
    });
    void loadElectronState();

    return () => {
      ignore = true;
      unsubscribe?.();
    };
  }, [applyPlayerState, isOutputRoute]);

  useEffect(() => {
    if (window.vjEngine || !isOutputRoute) {
      return;
    }

    const token = new URLSearchParams(window.location.search).get("token");

    if (!token) {
      return;
    }

    let cancelled = false;
    let loading = false;
    const loadRemoteOutputState = async () => {
      if (loading) {
        return;
      }

      loading = true;

      try {
        const response = await fetch(
          `/api/remote/status?token=${encodeURIComponent(token)}`,
          { cache: "no-store" },
        );
        const payload = (await response.json()) as { playerState?: unknown };

        if (!cancelled && hasPlayerStateShape(payload.playerState)) {
          const signature = outputPlaybackSignature(payload.playerState);

          if (signature !== outputStateSignatureRef.current) {
            outputStateSignatureRef.current = signature;
            applyPlayerState(payload.playerState);
          }
        }
      } catch {
        // Browser output preview keeps the last good frame if polling fails.
      } finally {
        loading = false;
      }
    };
    const timer = window.setInterval(loadRemoteOutputState, 1000);

    void loadRemoteOutputState();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [applyPlayerState, isOutputRoute]);

  useEffect(() => {
    if (!ownsBeatClock) {
      return;
    }

    window.vjEngine?.updateBeatClockState(beatClock.state);
  }, [beatClock.state, ownsBeatClock]);

  useEffect(() => {
    if (!ownsBeatClock) {
      return;
    }

    const unsubscribe = window.vjEngine?.onRemoteAction((action) => {
      if (action.type === "tap-bpm") {
        tap();
      }

      if (action.type === "toggle-bpm-lock") {
        toggleLock();
      }

      if (action.type === "start-live") {
        void startLive();
      }

      if (action.type === "start-system-audio") {
        void startSystemAudio();
      }

      if (action.type === "start-simulator") {
        startSimulator();
      }

      if (action.type === "stop-beatclock") {
        stop();
      }

      if (action.type === "set-visual-offset") {
        setOffset(Number(action.offsetMs));
      }
    });

    return () => {
      unsubscribe?.();
    };
  }, [
    ownsBeatClock,
    startLive,
    startSimulator,
    startSystemAudio,
    stop,
    tap,
    toggleLock,
    setOffset,
  ]);

  const dispatchPlayerCommand = useCallback(
    (command: PlayerCommand) => {
      if (!window.vjEngine) {
        applyPlayerState(
          reducePlayerState(playerStateRuntimeRef.current, command),
          isOutputRoute || command.type !== "scheduler-frame",
        );
        return;
      }

      window.vjEngine.dispatchPlayerCommand(command);
    },
    [applyPlayerState, isOutputRoute],
  );

  const resetPlaybackSession = useCallback(() => {
    if (!window.vjEngine) {
      applyPlayerState(
        reducePlayerState(playerStateRuntimeRef.current, {
          type: "replace-playlist",
          playlist: [],
          libraryStatus: {
            ...playerStateRuntimeRef.current.controls.libraryStatus,
            activeSource: "library",
          },
        }),
      );
      return Promise.resolve();
    }

    return window.vjEngine.resetPlaybackSession().then((nextState) => {
      if (hasPlayerStateShape(nextState)) {
        applyPlayerState(nextState);
      }
    });
  }, [applyPlayerState]);

  const openOutput = useCallback(
    (displayId?: number) => {
      if (!window.vjEngine) {
        window.open(
          `${window.location.origin}${window.location.pathname}#/output`,
        );
        applyPlayerState(
          reducePlayerState(playerStateRuntimeRef.current, {
            type: "mark-output-open",
            open: true,
            displayId: displayId ?? 0,
          }),
        );
        return;
      }

      void window.vjEngine.openOutputWindow(displayId).then((nextState) => {
        if (hasPlayerStateShape(nextState)) {
          applyPlayerState(nextState);
        }
      });
    },
    [applyPlayerState],
  );

  const closeOutput = useCallback(() => {
    if (!window.vjEngine) {
      applyPlayerState(
        reducePlayerState(playerStateRuntimeRef.current, {
          type: "mark-output-open",
          open: false,
        }),
      );
      return;
    }

    void window.vjEngine.closeOutputWindow().then((nextState) => {
      if (hasPlayerStateShape(nextState)) {
        applyPlayerState(nextState);
      }
    });
  }, [applyPlayerState]);

  const refreshLibrary = useCallback(() => {
    if (!window.vjEngine) {
      return;
    }

    void window.vjEngine.refreshLibrary().then(async (nextState) => {
      if (hasPlayerStateShape(nextState)) {
        applyPlayerState(nextState);
        const nextLibraryClips = await window.vjEngine?.listLibraryAssets();

        const validLibraryClips = hasMediaClipArrayShape(nextLibraryClips)
          ? nextLibraryClips
          : nextState.playlist;

        setLibraryClips((current) =>
          reconcileMediaClips(current, validLibraryClips),
        );
      }
    });
  }, [applyPlayerState]);

  const changeLocale = useCallback((nextLocale: Locale) => {
    persistLocale(nextLocale);
    setLocale(nextLocale);
  }, []);

  useBeatScheduler({
    enabled: ownsBeatClock,
    beatClockState: effectiveBeatClockState,
    playerState,
    getPlayerState: getCurrentPlayerState,
    dispatchPlayerCommand,
  });

  if (isOutputRoute) {
    return (
      <Suspense fallback={<RouteLoading output />}>
        <OutputApp
          playerState={playerState}
          dispatchPlayerCommand={dispatchPlayerCommand}
          messages={t}
        />
      </Suspense>
    );
  }

  if (isRemoteRoute) {
    return (
      <Suspense fallback={<RouteLoading />}>
        <RemoteApp locale={locale} messages={t} onLocaleChange={changeLocale} />
      </Suspense>
    );
  }

  if (isUploadRoute) {
    return (
      <Suspense fallback={<RouteLoading />}>
        <UploadApp messages={t} />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<RouteLoading />}>
      <ControlApp
        buildProvenance={buildProvenance}
        runtimeStatus={runtimeStatus}
        playerState={playerState}
        libraryClips={libraryClips}
        displays={displays}
        selectedDisplayId={selectedDisplayId}
        onSelectedDisplayChange={setSelectedDisplayId}
        beatClock={controlBeatClock}
        beatClockRealtimeStore={beatClockRealtimeStore}
        remoteStatus={remoteStatus}
        locale={locale}
        messages={t}
        onLocaleChange={changeLocale}
        dispatchPlayerCommand={dispatchPlayerCommand}
        resetPlaybackSession={resetPlaybackSession}
        refreshLibrary={refreshLibrary}
        openOutput={openOutput}
        closeOutput={closeOutput}
        realtimeStore={playerRealtimeStore}
      />
    </Suspense>
  );
}

function RouteLoading({ output = false }: { output?: boolean }) {
  return (
    <main
      className={
        output ? "route-loading route-loading-output" : "route-loading"
      }
      aria-busy="true"
      aria-label="Loading interface"
    />
  );
}

function currentRoute(): string {
  return window.location.hash.replace("#", "").split("?")[0] || "/";
}
