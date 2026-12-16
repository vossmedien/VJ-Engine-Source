import { describe, expect, it } from "vitest";
import { isRemoteConnectionOnline } from "./remoteConnection";

describe("remote connection state", () => {
  it("treats a healthy status poll as online even without websocket", () => {
    expect(
      isRemoteConnectionOnline({
        httpReachable: true,
        socketConnected: false,
      }),
    ).toBe(true);
  });

  it("treats an open websocket as online even before polling returns", () => {
    expect(
      isRemoteConnectionOnline({
        httpReachable: false,
        socketConnected: true,
      }),
    ).toBe(true);
  });

  it("is offline only when both channels are unavailable", () => {
    expect(
      isRemoteConnectionOnline({
        httpReachable: false,
        socketConnected: false,
      }),
    ).toBe(false);
  });
});
