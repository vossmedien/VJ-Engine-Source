import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Messages } from "../i18n";
import type { BeatClockState } from "../lib/beatClock";
import type { MediaClip, PlayerState } from "../lib/player";
import { reloadForRemoteBuild } from "./remoteBuildReload";
import {
  formatRemoteError,
  parseSocketMessage,
  socketUrl,
} from "./remoteTransport";
import {
  resolveRemotePayloadSnapshot,
  resolveRemoteStateEnvelope,
  type RemoteStateEnvelope,
} from "./remoteStateTransport";

export type RemotePayload = {
  remote: RemoteStatus;
  buildProvenance?: BuildProvenance | null;
  playerState: PlayerState;
  libraryClips?: MediaClip[];
  beatClockState?: BeatClockState | null;
  displays: DisplayInfo[];
  eventSets?: EventSetRuntimeStatus | null;
};

export function useRemoteTransportState(input: {
  messages: Messages;
  token: string | null;
}) {
  const { messages, token } = input;
  const [payload, setPayloadState] = useState<RemotePayload | null>(null);
  const payloadRef = useRef<RemotePayload | null>(null);
  const revisionRef = useRef<number | null>(null);
  const [httpReachable, setHttpReachable] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const [error, setError] = useState("");
  const [aiJobs, setAiJobs] = useState<AiVideoJobStatus[]>([]);
  const setPayload = useCallback<
    Dispatch<SetStateAction<RemotePayload | null>>
  >((value) => {
    setPayloadState((current) => {
      const authoritativeCurrent = payloadRef.current ?? current;
      const next =
        typeof value === "function" ? value(authoritativeCurrent) : value;
      if (next === null) {
        revisionRef.current = null;
        payloadRef.current = null;
        return null;
      }
      const resolution = resolveRemotePayloadSnapshot(
        authoritativeCurrent,
        revisionRef.current,
        next,
      );
      if (!resolution.applied || !resolution.payload) {
        return authoritativeCurrent;
      }
      revisionRef.current = resolution.revision;
      payloadRef.current = resolution.payload;
      return resolution.payload;
    });
  }, []);

  useEffect(() => {
    if (!token) return;
    let websocket: WebSocket | null = null;
    let cancelled = false;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let livenessTimer: number | null = null;
    let statusRequest: Promise<void> | null = null;
    let socketHealthy = false;

    const stopFallbackPolling = () => {
      if (pollTimer === null) return;
      window.clearInterval(pollTimer);
      pollTimer = null;
    };

    const startFallbackPolling = () => {
      if (pollTimer !== null || cancelled) return;
      pollTimer = window.setInterval(() => void loadStatus(), 1_500);
    };

    const armLivenessFallback = () => {
      if (livenessTimer !== null) window.clearTimeout(livenessTimer);
      livenessTimer = window.setTimeout(() => {
        livenessTimer = null;
        socketHealthy = false;
        startFallbackPolling();
        void loadStatus();
      }, 8_000);
    };

    const loadStatus = () => {
      if (statusRequest) return statusRequest;
      statusRequest = (async () => {
        try {
          const response = await fetch(
            `/api/remote/status?token=${encodeURIComponent(token)}`,
          );
          const status = (await response.json()) as
            ({ ok: true } & RemotePayload) | { ok: false; error: string };
          if (cancelled) return;
          if (!status.ok) {
            if (!socketHealthy) {
              setHttpReachable(false);
              setError(formatRemoteError(messages, status.error));
            }
            return;
          }
          setError("");
          setHttpReachable(true);
          if (!reloadForRemoteBuild(status.remote.clientBuildId)) {
            const nextPayload = status as RemotePayload;
            const resolution = resolveRemotePayloadSnapshot(
              payloadRef.current,
              revisionRef.current,
              nextPayload,
            );
            if (resolution.applied && resolution.payload) {
              revisionRef.current = resolution.revision;
              payloadRef.current = resolution.payload;
              setPayloadState(resolution.payload);
            }
          }
        } catch (requestError) {
          if (!cancelled && !socketHealthy) {
            setHttpReachable(false);
            setError(
              requestError instanceof Error
                ? requestError.message
                : String(requestError),
            );
          }
        } finally {
          statusRequest = null;
        }
      })();
      return statusRequest;
    };

    const connectSocket = () => {
      websocket?.close();
      const socket = new WebSocket(socketUrl(token));
      websocket = socket;
      socket.onopen = () => {
        if (websocket !== socket || cancelled) return;
        socketHealthy = true;
        armLivenessFallback();
        setError("");
        setHttpReachable(true);
        setSocketConnected(true);
      };
      socket.onclose = () => {
        if (websocket !== socket) return;
        socketHealthy = false;
        if (livenessTimer !== null) window.clearTimeout(livenessTimer);
        livenessTimer = null;
        setSocketConnected(false);
        startFallbackPolling();
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connectSocket, 1_500);
        }
      };
      socket.onerror = () => {
        if (websocket !== socket) return;
        socketHealthy = false;
        if (livenessTimer !== null) window.clearTimeout(livenessTimer);
        livenessTimer = null;
        setSocketConnected(false);
        startFallbackPolling();
        socket.close();
      };
      socket.onmessage = (event) => {
        if (websocket !== socket || cancelled) return;
        socketHealthy = true;
        armLivenessFallback();
        setError("");
        setHttpReachable(true);
        setSocketConnected(true);
        const message = parseSocketMessage<unknown>(event.data);
        if (message.type === "state" || message.type === "state-delta") {
          const resolution = resolveRemoteStateEnvelope(
            payloadRef.current,
            revisionRef.current,
            message as RemoteStateEnvelope,
          );
          if (resolution.resync) {
            void loadStatus();
            return;
          }
          if (resolution.applied && resolution.payload) {
            if (
              !reloadForRemoteBuild(resolution.payload.remote.clientBuildId)
            ) {
              revisionRef.current = resolution.revision;
              payloadRef.current = resolution.payload;
              setPayloadState(resolution.payload);
              setError("");
              stopFallbackPolling();
            }
          }
        } else if (message.type === "beat-clock" && message.payload) {
          setPayloadState((current) => {
            const next = current
              ? {
                  ...current,
                  beatClockState: message.payload as BeatClockState,
                }
              : current;
            payloadRef.current = next;
            return next;
          });
          if (payloadRef.current) stopFallbackPolling();
        }
      };
    };

    connectSocket();
    startFallbackPolling();
    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (livenessTimer !== null) window.clearTimeout(livenessTimer);
      stopFallbackPolling();
      websocket?.close();
    };
  }, [messages, token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const loadAiJobs = async () => {
      try {
        const response = await fetch(
          `/api/ai-video/jobs?token=${encodeURIComponent(token)}`,
        );
        const result = (await response.json()) as {
          ok?: boolean;
          jobs?: AiVideoJobStatus[];
        };
        if (!cancelled && result.ok) setAiJobs(result.jobs ?? []);
      } catch {
        if (!cancelled) setAiJobs([]);
      }
    };
    const timer = window.setInterval(() => void loadAiJobs(), 2_500);
    void loadAiJobs();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token]);

  return {
    aiJobs,
    error,
    httpReachable,
    payload,
    setError,
    setHttpReachable,
    setPayload,
    socketConnected,
  };
}
