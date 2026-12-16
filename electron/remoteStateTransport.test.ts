// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { WebSocket } from "ws";
import { createInitialPlayerState, reducePlayerState } from "./playerState";
import {
  applyPlayerStateFastPatch,
  type PlayerStateFastPatch,
} from "./playerStateTransport";
import { RemoteServer } from "./remoteServer";

let remote: RemoteServer | null = null;

afterEach(async () => {
  await remote?.stop();
  remote = null;
});

describe("remote state transport", () => {
  it("coalesces scheduler frames into a versioned delta", async () => {
    let state = createInitialPlayerState([]);
    remote = createRemote(() => state);
    const socket = connectInProcess(remote);
    const initial = socket.messages().at(0)!;

    state = reducePlayerState(state, schedulerFrame(1));
    remote.broadcast("fast");
    state = reducePlayerState(state, schedulerFrame(2));
    remote.broadcast("fast");
    state = reducePlayerState(state, schedulerFrame(3));
    remote.broadcast("fast");

    await delay(15);
    const delta = socket.messages().at(1)!;
    expect(delta).toMatchObject({
      baseRevision: 0,
      protocolVersion: 1,
      revision: 3,
      type: "state-delta",
    });
    const reconstructed = applyPlayerStateFastPatch(
      (
        initial.payload as {
          playerState: ReturnType<typeof createInitialPlayerState>;
        }
      ).playerState,
      (delta.payload as { playerState: PlayerStateFastPatch }).playerState,
    );
    expect(reconstructed.visual.frame.beatIndex).toBe(3);
    expect(remote.status().transport).toMatchObject({
      coalescedBroadcasts: 2,
      deltaMessagesSent: 1,
      revision: 3,
    });
  });

  it("advances revisions without websocket clients and reconnects with that snapshot", () => {
    let state = createInitialPlayerState([]);
    remote = createRemote(() => state);

    state = reducePlayerState(state, { type: "set-playing", playing: false });
    remote.broadcast();

    expect(remote.status().transport.revision).toBe(1);
    const reconnected = connectInProcess(remote);
    expect(reconnected.messages().at(0)).toMatchObject({
      type: "state",
      protocolVersion: 1,
      revision: 1,
      payload: { playerState: { playing: false } },
    });
  });

  it("does not send an older delta to a client that joined during coalescing", async () => {
    let state = createInitialPlayerState([]);
    remote = createRemote(() => state);
    const existing = connectInProcess(remote);

    state = reducePlayerState(state, schedulerFrame(1));
    remote.broadcast("fast");
    const joinedAtCurrentRevision = connectInProcess(remote);

    await delay(15);
    expect(existing.messages().at(1)).toMatchObject({
      baseRevision: 0,
      revision: 1,
      type: "state-delta",
    });
    expect(joinedAtCurrentRevision.messages()).toHaveLength(1);
    expect(joinedAtCurrentRevision.messages().at(0)).toMatchObject({
      revision: 1,
      type: "state",
    });
  });

  it("starts every reconnected client with a current full snapshot", async () => {
    let state = createInitialPlayerState([]);
    remote = createRemote(() => state);
    const first = connectInProcess(remote);
    first.close();

    state = reducePlayerState(state, { type: "set-playing", playing: false });
    remote.broadcast();
    const second = connectInProcess(remote);
    const snapshot = second.messages().at(0)!;

    expect(snapshot).toMatchObject({ revision: 1, type: "state" });
    expect(
      (snapshot.payload as { playerState: { playing: boolean } }).playerState
        .playing,
    ).toBe(false);
  });

  it("skips backed-up sockets and exposes byte/buffer counters", () => {
    remote = createRemote(() => createInitialPlayerState([]), {
      websocketHighWaterMarkBytes: 16_384,
    });
    const send = vi.fn();
    const fakeSocket = {
      bufferedAmount: 20_000,
      readyState: WebSocket.OPEN,
      send,
    } as unknown as WebSocket;
    const result = (
      remote as unknown as {
        sendSerialized: (
          socket: WebSocket,
          message: string,
          kind: "delta",
        ) => boolean;
      }
    ).sendSerialized(fakeSocket, '{"type":"state-delta"}', "delta");

    expect(result).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(remote.status().transport).toMatchObject({
      backpressureSkips: 1,
      highWaterMarkBytes: 16_384,
      maxBufferedAmountBytes: 20_000,
      messagesSent: 0,
    });
  });

  it("recovers a backed-up client with a full resync snapshot", async () => {
    let state = createInitialPlayerState([]);
    remote = createRemote(() => state, {
      websocketHighWaterMarkBytes: 16_384,
    });
    const socket = connectInProcess(remote);
    socket.bufferedAmount = 20_000;

    state = reducePlayerState(state, schedulerFrame(1));
    remote.broadcast("fast");
    await delay(15);
    expect(socket.messages()).toHaveLength(1);

    socket.bufferedAmount = 0;
    state = reducePlayerState(state, schedulerFrame(2));
    remote.broadcast("fast");
    await delay(15);

    expect(socket.messages().at(1)).toMatchObject({
      revision: 2,
      type: "state",
    });
    expect(remote.status().transport).toMatchObject({
      backpressureSkips: 1,
      resyncSnapshotsSent: 1,
      revision: 2,
    });
  });

  it("returns command state and revision from the same mutation", async () => {
    let state = createInitialPlayerState([]);
    remote = createRemote(() => state, {
      dispatchPlayerCommand: (
        command: Parameters<typeof reducePlayerState>[1],
      ) => {
        state = reducePlayerState(state, command);
        remote?.broadcast();
        return state;
      },
    });
    const socket = connectInProcess(remote);
    const status = await remote.start();
    const response = await fetch(
      `http://127.0.0.1:${status.port}/api/remote/command?token=test-token`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: "set-playing", playing: false }),
      },
    );
    const result = (await response.json()) as {
      ok: boolean;
      state: {
        playerState: { playing: boolean };
        remote: { transport: { revision: number } };
      };
    };

    expect(result).toMatchObject({
      ok: true,
      state: {
        playerState: { playing: false },
        remote: { transport: { revision: 1 } },
      },
    });
    expect(remote.status().transport.revision).toBe(1);
    await delay(15);
    expect(socket.messages().at(1)).toMatchObject({
      revision: 1,
      type: "state",
    });
  });
});

function createRemote(
  getPlayerState: () => ReturnType<typeof createInitialPlayerState>,
  overrides: Record<string, unknown> = {},
): RemoteServer {
  return new RemoteServer({
    getBeatClockState: () => null,
    getDisplays: () => [],
    getLibraryClips: () => [],
    getPlayerState,
    getRuntimePaths: () => ({}),
    port: 0,
    resolveMediaPath: () => null,
    stateBroadcastCoalesceMs: 5,
    staticRoot: process.cwd(),
    token: "test-token",
    ...overrides,
  } as never);
}

function connectInProcess(remote: RemoteServer): TestSocket {
  const socket = new TestSocket();
  (
    remote as unknown as {
      websocketServer: EventEmitter;
    }
  ).websocketServer.emit("connection", socket);
  return socket;
}

class TestSocket extends EventEmitter {
  bufferedAmount = 0;
  readyState: number = WebSocket.OPEN;
  readonly sent: string[] = [];

  send(message: string): void {
    this.sent.push(message);
  }

  close(): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.emit("close");
  }

  messages(): Record<string, unknown>[] {
    return this.sent.map(
      (message) => JSON.parse(message) as Record<string, unknown>,
    );
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function schedulerFrame(beatIndex: number) {
  return {
    type: "scheduler-frame" as const,
    crossfadeMs: 500,
    frame: {
      atMs: 1_000,
      beatIndex,
      bpm: 120,
      confidence: 1,
      mode: "locked" as const,
      phase: 0.5,
      uniforms: {
        bloom: 0,
        contrast: 1,
        energy: 0.5,
        flash: 0,
        high: 0.2,
        hueRotateDeg: 0,
        low: 0.3,
        mid: 0.4,
        pulse: 0.5,
        saturation: 1,
      },
    },
    message: "test",
    nextSwitchBeat: beatIndex + 4,
    playbackRates: { A: 1, B: 1 },
  };
}
