import type { MediaClip, PlayerCommand, PlayerState } from "./lib/player";

export function installRemoteTransportFixture(input: {
  dispatch: (command: PlayerCommand) => PlayerState;
  getLibrary: () => MediaClip[];
  getPayload: () => Record<string, unknown>;
  getPlayerState: () => PlayerState;
  setLibrary: (clips: MediaClip[]) => void;
}): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (request, init) => {
    const url = requestUrl(request);
    if (!url.pathname.startsWith("/api/")) return originalFetch(request, init);

    if (url.pathname === "/api/remote/status") {
      return jsonResponse({ ok: true, ...input.getPayload() });
    }
    if (url.pathname === "/api/ai-video/jobs") {
      return jsonResponse({ jobs: [], ok: true });
    }
    if (url.pathname === "/api/remote/command") {
      const command = await requestBody(request, init);
      applyRemoteCommand(input, command);
      return jsonResponse({ ok: true, state: input.getPayload() });
    }
    return jsonResponse({ ok: true });
  };

  class QaWebSocket {
    static readonly CLOSED = 3;
    static readonly CLOSING = 2;
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    readonly url: string;
    readyState = QaWebSocket.CONNECTING;
    onclose: ((event: CloseEvent) => unknown) | null = null;
    onerror: ((event: Event) => unknown) | null = null;
    onmessage: ((event: MessageEvent) => unknown) | null = null;
    onopen: ((event: Event) => unknown) | null = null;

    constructor(url: string | URL) {
      this.url = String(url);
      window.setTimeout(() => {
        if (this.readyState !== QaWebSocket.CONNECTING) return;
        this.readyState = QaWebSocket.OPEN;
        this.onopen?.(new Event("open"));
        const payload = input.getPayload();
        const remote = payload.remote as RemoteStatus;
        this.onmessage?.(
          new MessageEvent("message", {
            data: JSON.stringify({
              payload,
              protocolVersion: 1,
              revision: remote.transport?.revision ?? 0,
              type: "state",
            }),
          }),
        );
      }, 30);
    }

    close(): void {
      if (this.readyState === QaWebSocket.CLOSED) return;
      this.readyState = QaWebSocket.CLOSED;
      this.onclose?.(new CloseEvent("close", { code: 1000, wasClean: true }));
    }

    send(): void {}
  }

  Object.defineProperty(window, "WebSocket", {
    configurable: true,
    value: QaWebSocket,
    writable: true,
  });
}

export function applyRemoteCommand(
  input: {
    dispatch: (command: PlayerCommand) => PlayerState;
    getLibrary: () => MediaClip[];
    getPlayerState: () => PlayerState;
    setLibrary: (clips: MediaClip[]) => void;
  },
  payload: Record<string, unknown>,
): void {
  const command = String(payload.command ?? "");
  if (
    command === "next" ||
    command === "previous" ||
    command === "loop-limit-next"
  ) {
    input.dispatch({ type: command });
  } else if (command === "toggle-playing") {
    input.dispatch({
      type: "set-playing",
      playing: !input.getPlayerState().playing,
    });
  } else if (command === "set-playing") {
    input.dispatch({ type: "set-playing", playing: Boolean(payload.playing) });
  } else if (command === "toggle-blackout") {
    input.dispatch({
      type: "set-blackout",
      enabled: !input.getPlayerState().controls.blackout,
    });
  } else if (command === "set-style" && typeof payload.style === "string") {
    input.dispatch({
      type: "set-style",
      style: payload.style as PlayerState["controls"]["style"],
    });
  } else if (command === "set-autoplay-enabled") {
    input.dispatch({
      type: "set-scheduler-settings",
      settings: { enabled: Boolean(payload.enabled) },
    });
  } else if (command === "set-shuffle-enabled") {
    input.dispatch({
      type: "set-scheduler-settings",
      settings: { shuffle: Boolean(payload.enabled) },
    });
  } else if (command === "open-output" || command === "close-output") {
    input.dispatch({
      type: "mark-output-open",
      open: command === "open-output",
      displayId:
        command === "open-output" ? Number(payload.displayId ?? 0) : null,
    });
  } else if (command === "remove-clip" && typeof payload.clipId === "string") {
    input.dispatch({ type: "remove-clip", clipId: payload.clipId });
  } else if (command === "remove-clips" && Array.isArray(payload.clipIds)) {
    input.dispatch({
      type: "remove-clips",
      clipIds: payload.clipIds.map(String),
    });
  } else if (
    command === "delete-library-asset" &&
    typeof payload.assetId === "string"
  ) {
    input.setLibrary(
      input.getLibrary().filter((clip) => clip.assetId !== payload.assetId),
    );
  } else if (command === "play-clip" && typeof payload.clipId === "string") {
    const clip = input.getLibrary().find((item) => item.id === payload.clipId);
    input.dispatch(
      input.getPlayerState().playlist.some((item) => item.id === payload.clipId)
        ? { type: "play-clip", clipId: payload.clipId }
        : { type: "play-library-clip", clip: clip ?? input.getLibrary()[0]! },
    );
  } else if (command === "queue-next" && typeof payload.clipId === "string") {
    const clip = input.getLibrary().find((item) => item.id === payload.clipId);
    if (clip) input.dispatch({ type: "queue-clip-next", clip });
  }
}

export function requestUrl(request: RequestInfo | URL): URL {
  const value = request instanceof Request ? request.url : String(request);
  return new URL(value, window.location.origin);
}

export async function requestBody(
  request: RequestInfo | URL,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  const raw =
    typeof init?.body === "string"
      ? init.body
      : request instanceof Request
        ? await request.clone().text()
        : "{}";
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    headers: { "content-type": "application/json" },
    status: 200,
  });
}

export function subscribe<T>(
  listeners: Set<(value: T) => void>,
  listener: (value: T) => void,
) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
