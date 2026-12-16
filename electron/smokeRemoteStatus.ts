import type { RemoteServerStatus } from "./remoteServerTypes";

export function smokeRemoteStatus(
  status: RemoteServerStatus,
): Omit<RemoteServerStatus, "token"> {
  return {
    clientBuildId: status.clientBuildId,
    enabled: status.enabled,
    host: status.host,
    lanUrl: redactRemoteToken(status.lanUrl),
    localUrl: redactRemoteToken(status.localUrl),
    port: status.port,
    tokenRequired: status.tokenRequired,
    transport: status.transport,
    websocketClients: status.websocketClients,
  };
}

function redactRemoteToken(value: string): string {
  try {
    const url = new URL(value);

    if (url.searchParams.has("token")) {
      url.searchParams.set("token", "[redacted]");
    }

    return url.toString();
  } catch {
    return "[invalid-remote-url]";
  }
}
