export type RemoteConnectionState = {
  httpReachable: boolean;
  socketConnected: boolean;
};

export function isRemoteConnectionOnline(
  state: RemoteConnectionState,
): boolean {
  return state.httpReachable || state.socketConnected;
}
