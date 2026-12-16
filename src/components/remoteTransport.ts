import type { Messages } from "../i18n";

export function readRemoteToken(): string {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";

  if (token) {
    localStorage.setItem("vj-engine.remote-token", token);
    return token;
  }

  return localStorage.getItem("vj-engine.remote-token") ?? "";
}

export function socketUrl(token: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = new URL(`${protocol}//${window.location.host}/api/remote/socket`);
  url.searchParams.set("token", token);
  return url.toString();
}

export function parseSocketMessage<T>(data: unknown): {
  baseRevision?: number;
  protocolVersion?: number;
  revision?: number;
  type?: string;
  payload?: T;
} {
  try {
    return JSON.parse(String(data)) as {
      baseRevision?: number;
      protocolVersion?: number;
      revision?: number;
      type?: string;
      payload?: T;
    };
  } catch {
    return {};
  }
}

export function formatRemoteError(
  messages: Messages,
  code: string | undefined,
): string {
  switch (code) {
    case "unauthorized":
      return messages.remote.errors.unauthorized;
    case "invalid_payload":
      return messages.remote.errors.invalidPayload;
    case "invalid_asset":
      return messages.remote.errors.invalidAsset;
    case "invalid_clip":
      return messages.remote.errors.invalidClip;
    case "invalid_provider":
      return messages.remote.errors.invalidProvider;
    case "invalid_style":
      return messages.remote.errors.invalidStyle;
    case "not_found":
      return messages.remote.errors.notFound;
    case "unknown_command":
      return messages.remote.errors.unknownCommand;
    default:
      return messages.remote.errors.commandFailed;
  }
}
