import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteServer } from "./remoteServer";
import {
  registerInProcessRemote,
  requestJson,
  unregisterInProcessRemote,
} from "./remoteServerInProcessHarness.testUtils";

let remote: RemoteServer | null = null;

afterEach(async () => {
  unregisterInProcessRemote(remote);
  await remote?.stop();
  remote = null;
});

describe("remote DJ source selection", () => {
  it("does not build payloads without a websocket client", () => {
    const getPlayerState = vi.fn(() => ({}));
    remote = new RemoteServer({
      getPlayerState,
      staticRoot: process.cwd(),
      token: "test-token",
    } as never);

    remote.broadcast();
    remote.broadcastBeatClock();

    expect(getPlayerState).not.toHaveBeenCalled();
  });

  it("selects one authoritative source through the authenticated API", async () => {
    const selectTrackSource = vi.fn(async () => ({ ok: true }));
    remote = new RemoteServer({
      getPlayerState: () => ({}),
      selectTrackSource,
      staticRoot: process.cwd(),
      token: "test-token",
    } as never);
    const baseUrl = registerInProcessRemote(remote);

    const response = await requestJson(
      `${baseUrl}/api/track-sources/selection?token=test-token`,
      "POST",
      { mode: "manual", sourceId: "traktor" },
    );

    expect(response.status).toBe(200);
    expect(response.json.ok).toBe(true);
    expect(selectTrackSource).toHaveBeenCalledWith({
      mode: "manual",
      sourceId: "traktor",
    });
  });
});
