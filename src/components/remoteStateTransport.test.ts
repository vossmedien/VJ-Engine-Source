import { describe, expect, it } from "vitest";
import { createInitialPlayerState } from "../lib/player";
import {
  remotePayloadRevision,
  resolveRemotePayloadSnapshot,
  resolveRemoteStateEnvelope,
} from "./remoteStateTransport";
import type { RemotePayload } from "./useRemoteTransportState";

describe("remote state transport", () => {
  it("accepts a versioned full snapshot and records its revision", () => {
    const payload = fakePayload(4);
    const result = resolveRemoteStateEnvelope(null, null, {
      type: "state",
      protocolVersion: 1,
      revision: 4,
      payload,
    });

    expect(result).toMatchObject({
      applied: true,
      payload,
      resync: false,
      revision: 4,
    });
  });

  it("applies an in-order visual delta without replacing slow state", () => {
    const payload = fakePayload(4);
    const nextVisual = {
      ...payload.playerState.visual,
      progress: 0.75,
    };
    const result = resolveRemoteStateEnvelope(payload, 4, {
      type: "state-delta",
      protocolVersion: 1,
      baseRevision: 4,
      revision: 5,
      payload: { playerState: { visual: nextVisual } },
    });

    expect(result.applied).toBe(true);
    expect(result.resync).toBe(false);
    expect(result.revision).toBe(5);
    expect(result.payload?.playerState.visual).toEqual(nextVisual);
    expect(result.payload?.libraryClips).toBe(payload.libraryClips);
    expect(remotePayloadRevision(result.payload)).toBe(5);
  });

  it("requests a full resync when a delta revision was lost", () => {
    const payload = fakePayload(4);
    const result = resolveRemoteStateEnvelope(payload, 4, {
      type: "state-delta",
      protocolVersion: 1,
      baseRevision: 3,
      revision: 5,
      payload: { playerState: { visual: payload.playerState.visual } },
    });

    expect(result).toMatchObject({
      applied: false,
      payload,
      resync: true,
      revision: 4,
    });
  });

  it("reads the HTTP snapshot revision from transport metrics", () => {
    expect(remotePayloadRevision(fakePayload(12))).toBe(12);
  });

  it("ignores equal and older full snapshots instead of rolling state back", () => {
    const current = fakePayload(8, false);
    const equal = resolveRemoteStateEnvelope(current, 8, {
      type: "state",
      protocolVersion: 1,
      revision: 8,
      payload: fakePayload(8, true),
    });
    const older = resolveRemoteStateEnvelope(current, 8, {
      type: "state",
      protocolVersion: 1,
      revision: 7,
      payload: fakePayload(7, true),
    });

    expect(equal).toMatchObject({
      applied: false,
      payload: current,
      resync: false,
    });
    expect(older).toMatchObject({
      applied: false,
      payload: current,
      resync: false,
    });
  });

  it("rejects a full envelope whose embedded snapshot revision disagrees", () => {
    const current = fakePayload(4);
    expect(
      resolveRemoteStateEnvelope(current, 4, {
        type: "state",
        protocolVersion: 1,
        revision: 6,
        payload: fakePayload(5),
      }),
    ).toMatchObject({ applied: false, payload: current, resync: true });
  });

  it("keeps newer websocket data when delayed status and command snapshots arrive", () => {
    const websocket = fakePayload(12, false);
    const delayedStatus = resolveRemotePayloadSnapshot(
      websocket,
      12,
      fakePayload(11, true),
    );
    const delayedCommand = resolveRemotePayloadSnapshot(
      websocket,
      12,
      fakePayload(12, true),
    );

    expect(delayedStatus).toMatchObject({
      applied: false,
      payload: websocket,
      revision: 12,
    });
    expect(delayedCommand).toMatchObject({
      applied: false,
      payload: websocket,
      revision: 12,
    });
    expect(delayedCommand.payload?.playerState.playing).toBe(false);
  });
});

function fakePayload(revision: number, playing = true): RemotePayload {
  const playerState = createInitialPlayerState([]);
  playerState.playing = playing;
  return {
    displays: [],
    libraryClips: [],
    playerState,
    remote: {
      clientBuildId: "index-build.js",
      enabled: true,
      host: "127.0.0.1",
      lanUrl: "http://127.0.0.1:4020/",
      localUrl: "http://127.0.0.1:4020/",
      port: 4020,
      tokenRequired: true,
      transport: {
        backpressureSkips: 0,
        beatMessagesSent: 0,
        bufferedAmountBytes: 0,
        bytesSent: 0,
        coalescedBroadcasts: 0,
        controlMessagesSent: 0,
        deltaMessagesSent: 0,
        fullSnapshotsSent: 1,
        highWaterMarkBytes: 262_144,
        maxBufferedAmountBytes: 0,
        messagesSent: 1,
        protocolVersion: 1,
        resyncSnapshotsSent: 0,
        revision,
      },
      websocketClients: 1,
    },
  };
}
