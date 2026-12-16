import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { formatMessage, type Messages } from "../i18n";
import { detectNewLibraryClips } from "../lib/libraryClipNotifications";
import type { MediaClip, PlayerState } from "../lib/player";
import {
  remoteCommandFeedback,
  remoteCommandPendingKey,
  type RemoteFeedbackItem,
} from "./remoteFeedback";
import { formatRemoteError } from "./remoteTransport";
import type { RemotePayload } from "./useRemoteTransportState";

const MIN_PENDING_MS = 450;

type Input = {
  messages: Messages;
  observedLibraryClipIdsRef: MutableRefObject<Set<string> | null>;
  playerState: PlayerState | null;
  setError: Dispatch<SetStateAction<string>>;
  setHttpReachable: Dispatch<SetStateAction<boolean>>;
  setPayload: Dispatch<SetStateAction<RemotePayload | null>>;
  token: string | null;
};

export function useRemoteCommands(input: Input) {
  const {
    messages,
    observedLibraryClipIdsRef,
    playerState,
    setError,
    setHttpReachable,
    setPayload,
    token,
  } = input;
  const [feedback, setFeedback] = useState<RemoteFeedbackItem | null>(null);
  const [pendingKeys, setPendingKeys] = useState<string[]>([]);
  const pendingKeysRef = useRef(new Set<string>());
  const timersRef = useRef<number[]>([]);

  const showFeedback = useCallback(
    (tone: RemoteFeedbackItem["tone"], message: string | null) => {
      if (message) setFeedback({ id: Date.now(), message, tone });
    },
    [],
  );

  const sendCommand = useCallback(
    async (
      command: Record<string, unknown>,
      feedbackOverride?: string,
    ): Promise<boolean> => {
      const pendingKey = remoteCommandPendingKey(command);
      if (pendingKey && pendingKeysRef.current.has(pendingKey)) {
        showFeedback("success", messages.remote.feedback.actionPending);
        return false;
      }
      if (!token) {
        setError(messages.remote.errors.missingToken);
        showFeedback("error", messages.remote.errors.missingToken);
        return false;
      }
      if (pendingKey) {
        pendingKeysRef.current.add(pendingKey);
        setPendingKeys([...pendingKeysRef.current]);
      }
      const startedAt = Date.now();
      try {
        const response = await fetch(
          `/api/remote/command?token=${encodeURIComponent(token)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(command),
          },
        );
        const result = (await response.json()) as {
          ok?: boolean;
          error?: string;
          state?: RemotePayload;
        };
        setHttpReachable(true);
        if (!result.ok) {
          const message = formatRemoteError(messages, result.error);
          setError(message);
          showFeedback("error", message);
          return false;
        }
        setError("");
        const libraryFeedback = result.state?.libraryClips
          ? newLibraryClipFeedback(
              messages,
              observedLibraryClipIdsRef,
              result.state.libraryClips,
            )
          : null;
        showFeedback(
          "success",
          libraryFeedback ??
            feedbackOverride ??
            remoteCommandFeedback(messages, command, playerState),
        );
        if (result.state) setPayload(result.state);
        return true;
      } catch {
        setHttpReachable(false);
        setError(messages.remote.errors.commandFailed);
        showFeedback("error", messages.remote.errors.commandFailed);
        return false;
      } finally {
        if (pendingKey)
          scheduleRelease(
            pendingKey,
            startedAt,
            pendingKeysRef,
            timersRef,
            setPendingKeys,
          );
      }
    },
    [
      messages,
      observedLibraryClipIdsRef,
      playerState,
      setError,
      setHttpReachable,
      setPayload,
      showFeedback,
      token,
    ],
  );

  const isCommandPending = useCallback(
    (command: Record<string, unknown>) => {
      const key = remoteCommandPendingKey(command);
      return Boolean(key && pendingKeys.includes(key));
    },
    [pendingKeys],
  );

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2_800);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  useEffect(
    () => () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  return { feedback, isCommandPending, sendCommand, showFeedback };
}

function scheduleRelease(
  key: string,
  startedAt: number,
  keysRef: MutableRefObject<Set<string>>,
  timersRef: MutableRefObject<number[]>,
  setKeys: Dispatch<SetStateAction<string[]>>,
): void {
  const delay = Math.max(0, MIN_PENDING_MS - (Date.now() - startedAt));
  const timer = window.setTimeout(() => {
    keysRef.current.delete(key);
    setKeys([...keysRef.current]);
    timersRef.current = timersRef.current.filter((value) => value !== timer);
  }, delay);
  timersRef.current.push(timer);
}

function newLibraryClipFeedback(
  messages: Messages,
  observedIdsRef: MutableRefObject<Set<string> | null>,
  clips: MediaClip[],
): string | null {
  const result = detectNewLibraryClips(observedIdsRef.current, clips);
  observedIdsRef.current = result.nextIds;
  if (!result.newClips.length) return null;
  return result.newClips.length === 1
    ? formatMessage(messages.library.newClipToastDetail, {
        title: result.newClips[0]?.title ?? "",
      })
    : formatMessage(messages.library.newClipToastDetailPlural, {
        count: result.newClips.length,
      });
}
