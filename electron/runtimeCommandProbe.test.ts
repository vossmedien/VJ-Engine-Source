import { beforeAll, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";

type CommandProbeModule = {
  openRemoteTransportObserver: (options: { socketUrl: string }) => Promise<{
    close: () => Promise<void>;
    snapshot: () => { errors: number; messagesReceived: number };
  }>;
  summarizeCommandAcks: (
    samples: number[],
    options: { label: string; limitMs: number; minimumSamples?: number },
  ) => {
    p95Ms: number | null;
    passed: boolean;
    sampleCount: number;
  };
  summarizeRemoteTransport: (
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) => {
    backpressureSkipsDelta: number;
    bytesPerSecond: number;
    passed: boolean;
    serverBytesDelta: number;
    serverMessagesDelta: number;
  };
};

let probe: CommandProbeModule;

beforeAll(async () => {
  const modulePath: string = "../scripts/runtime-command-probe.mjs";
  probe = await import(modulePath);
});

describe("runtime command and transport performance probe", () => {
  it("uses nearest-rank p95 and enforces the sample floor", () => {
    const samples = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(
      probe.summarizeCommandAcks(samples, {
        label: "local",
        limitMs: 19,
      }),
    ).toMatchObject({ p95Ms: 19, passed: true, sampleCount: 20 });

    expect(
      probe.summarizeCommandAcks(samples.slice(0, 19), {
        label: "local",
        limitMs: 100,
      }).passed,
    ).toBe(false);
  });

  it("fails an acknowledgement series whose p95 exceeds its budget", () => {
    const samples = [...Array(18).fill(40), 101, 130];
    expect(
      probe.summarizeCommandAcks(samples, {
        label: "local",
        limitMs: 100,
      }),
    ).toMatchObject({ p95Ms: 101, passed: false });
  });

  it("reports measured transport deltas and accepts a drained receiver", () => {
    const result = probe.summarizeRemoteTransport(
      snapshot({ at: 1_000, bytes: 100, messages: 2, revision: 4 }),
      snapshot({ at: 3_000, bytes: 1_100, messages: 12, revision: 14 }),
    );

    expect(result).toMatchObject({
      backpressureSkipsDelta: 0,
      bytesPerSecond: 500,
      passed: true,
      serverBytesDelta: 1_000,
      serverMessagesDelta: 10,
    });
  });

  it("keeps one runtime error listener while the observer receives messages", async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((resolve) => server.once("listening", resolve));
    const delivered = new Promise<void>((resolve) => {
      server.on("connection", (client) => {
        for (let index = 0; index < 20; index += 1) client.send("{}");
        client.send("{}", () => resolve());
      });
    });
    const { port } = server.address() as { port: number };
    const warnings: Error[] = [];
    const onWarning = (warning: Error) => warnings.push(warning);
    process.on("warning", onWarning);
    const observer = await probe.openRemoteTransportObserver({
      socketUrl: `ws://127.0.0.1:${port}`,
    });
    await delivered;
    await new Promise((resolve) => setTimeout(resolve, 50));

    try {
      expect(observer.snapshot().messagesReceived).toBe(21);
      expect(
        warnings.filter(
          (warning) => warning.name === "MaxListenersExceededWarning",
        ),
      ).toEqual([]);
    } finally {
      process.off("warning", onWarning);
      await observer.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("fails transport evidence with backpressure or no delivered messages", () => {
    const before = snapshot({
      at: 1_000,
      bytes: 100,
      messages: 2,
      revision: 4,
    });
    const after = snapshot({
      at: 2_000,
      backpressure: 1,
      bytes: 100,
      clientBytes: 100,
      clientMessages: 2,
      messages: 2,
      revision: 5,
    });

    expect(probe.summarizeRemoteTransport(before, after).passed).toBe(false);
  });
});

function snapshot({
  at,
  backpressure = 0,
  bytes,
  clientBytes = bytes,
  messages,
  clientMessages = messages,
  revision,
}: {
  at: number;
  backpressure?: number;
  bytes: number;
  clientBytes?: number;
  clientMessages?: number;
  messages: number;
  revision: number;
}) {
  return {
    capturedAtMs: at,
    client: {
      bytesReceived: clientBytes,
      clientCount: 1,
      errors: 0,
      messagesReceived: clientMessages,
    },
    server: {
      backpressureSkips: backpressure,
      bufferedAmountBytes: 0,
      bytesSent: bytes,
      coalescedBroadcasts: 0,
      highWaterMarkBytes: 262_144,
      maxBufferedAmountBytes: 0,
      messagesSent: messages,
      resyncSnapshotsSent: 0,
      revision,
      websocketClients: 1,
    },
  };
}
