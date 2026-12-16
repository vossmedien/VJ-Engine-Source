import { describe, expect, it } from "vitest";
import { smokeRemoteStatus } from "./smokeRemoteStatus";

const transport = {
  backpressureSkips: 0,
  beatMessagesSent: 0,
  bufferedAmountBytes: 0,
  bytesSent: 0,
  coalescedBroadcasts: 0,
  controlMessagesSent: 0,
  deltaMessagesSent: 0,
  fullSnapshotsSent: 0,
  highWaterMarkBytes: 262_144,
  maxBufferedAmountBytes: 0,
  messagesSent: 0,
  protocolVersion: 1,
  resyncSnapshotsSent: 0,
  revision: 0,
};

describe("smoke remote status", () => {
  it("redacts remote tokens from report URLs and fields", () => {
    const status = smokeRemoteStatus({
      clientBuildId: "build.js",
      enabled: true,
      host: "192.168.1.5",
      lanUrl: "http://192.168.1.5:4020/?token=super-secret&v=build.js#/remote",
      localUrl: "http://127.0.0.1:4020/?token=super-secret&v=build.js#/remote",
      port: 4020,
      token: "super-secret",
      tokenRequired: true,
      transport,
      websocketClients: 0,
    });

    expect(status).not.toHaveProperty("token");
    expect(JSON.stringify(status)).not.toContain("super-secret");
    expect(status.localUrl).toContain("token=%5Bredacted%5D");
    expect(status.lanUrl).toContain("token=%5Bredacted%5D");
  });

  it("fails closed for malformed remote URLs", () => {
    const status = smokeRemoteStatus({
      clientBuildId: "build.js",
      enabled: true,
      host: "127.0.0.1",
      lanUrl: "not a URL with token=secret",
      localUrl: "also invalid",
      port: 4020,
      tokenRequired: true,
      transport,
      websocketClients: 0,
    });

    expect(status.localUrl).toBe("[invalid-remote-url]");
    expect(status.lanUrl).toBe("[invalid-remote-url]");
  });
});
