import { WebSocket } from "ws";

const DEFAULT_SAMPLE_COUNT = 25;
const DEFAULT_TIMEOUT_MS = 2_000;

export async function measureLocalCommandAcks(
  debuggerClient,
  { sampleCount = DEFAULT_SAMPLE_COUNT, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const evaluation = await debuggerClient.send(
    "Runtime.evaluate",
    {
      awaitPromise: true,
      expression: `(async () => {
        if (!window.vjEngine?.dispatchPlayerCommand || !window.vjEngine?.onPlayerState) {
          return { error: "local player bridge is unavailable" };
        }
        const initial = await window.vjEngine.getPlayerState();
        const originalEnergy = Number(initial?.controls?.energy);
        const durations = [];
        const runOne = (target, measured) => new Promise((resolve, reject) => {
          let settled = false;
          let unsubscribe = () => {};
          const startedAt = performance.now();
          const timeout = setTimeout(() => {
            if (settled) return;
            settled = true;
            unsubscribe();
            reject(new Error("local command state acknowledgement timed out"));
          }, ${Number(timeoutMs)});
          unsubscribe = window.vjEngine.onPlayerState((state) => {
            if (settled || Math.abs(Number(state?.controls?.energy) - target) > 0.0001) return;
            settled = true;
            clearTimeout(timeout);
            unsubscribe();
            const elapsed = performance.now() - startedAt;
            if (measured) durations.push(elapsed);
            resolve(elapsed);
          });
          window.vjEngine.dispatchPlayerCommand({ type: "set-energy", value: target });
        });
        try {
          for (let index = 0; index < ${Number(sampleCount)}; index += 1) {
            await runOne(index % 2 === 0 ? 0.371 : 0.629, true);
          }
          if (Number.isFinite(originalEnergy)) {
            await runOne(originalEnergy, false);
          }
          return { durations };
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error), durations };
        }
      })()`,
      returnByValue: true,
    },
    Math.max(30_000, sampleCount * timeoutMs + 5_000),
  );
  const value = evaluation?.result?.value;
  if (evaluation?.exceptionDetails || value?.error) {
    const detail =
      value?.error ??
      evaluation?.exceptionDetails?.exception?.description ??
      evaluation?.exceptionDetails?.text ??
      "missing result";
    throw new Error(`local command acknowledgement probe failed: ${detail}`);
  }
  return summarizeCommandAcks(value?.durations, {
    label: "local-renderer-state-ack",
    limitMs: 100,
    minimumSamples: sampleCount,
  });
}

export async function measureRemoteCommandAcks({
  commandUrl,
  sampleCount = DEFAULT_SAMPLE_COUNT,
  statusUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const initialResponse = await fetchWithTimeout(
    statusUrl,
    {},
    timeoutMs,
  ).catch((error) => {
    throw new Error(
      `remote command acknowledgement initial read failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  });
  const initial = await initialResponse.json();
  if (!initialResponse.ok || initial.ok === false) {
    throw new Error(
      "remote command acknowledgement probe could not read state",
    );
  }
  const originalEnergy = Number(initial.playerState?.controls?.energy);
  const durations = [];
  const send = async (target, measured) => {
    const startedAt = performance.now();
    const response = await fetchWithTimeout(
      commandUrl,
      {
        body: JSON.stringify({ command: "set-energy", value: target }),
        headers: { "content-type": "application/json" },
        method: "POST",
      },
      timeoutMs,
    ).catch((error) => {
      throw new Error(
        `remote command acknowledgement request failed: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    });
    const result = await response.json();
    const elapsed = performance.now() - startedAt;
    if (
      !response.ok ||
      result.ok === false ||
      Math.abs(Number(result.state?.playerState?.controls?.energy) - target) >
        0.0001
    ) {
      throw new Error(
        `remote command state acknowledgement failed (${response.status})`,
      );
    }
    if (measured) durations.push(elapsed);
  };

  for (let index = 0; index < sampleCount; index += 1) {
    await send(index % 2 === 0 ? 0.413 : 0.587, true);
  }
  if (Number.isFinite(originalEnergy)) await send(originalEnergy, false);

  return summarizeCommandAcks(durations, {
    label: "localhost-http-json-state-ack",
    limitMs: 200,
    minimumSamples: sampleCount,
  });
}

export async function openRemoteTransportObserver({
  clientCount = 1,
  socketUrl,
  timeoutMs = 5_000,
}) {
  const clients = [];
  const counters = [];
  for (let index = 0; index < clientCount; index += 1) {
    const counter = { bytesReceived: 0, errors: 0, messagesReceived: 0 };
    counters.push(counter);
    const socket = new WebSocket(socketUrl);
    clients.push(socket);
    await waitForSocketReady(socket, counter, timeoutMs);
  }

  return {
    close: async () => {
      await Promise.all(clients.map((socket) => closeSocket(socket)));
    },
    snapshot: () => ({
      bytesReceived: counters.reduce(
        (total, counter) => total + counter.bytesReceived,
        0,
      ),
      clientCount: clients.filter(
        (socket) => socket.readyState === WebSocket.OPEN,
      ).length,
      errors: counters.reduce((total, counter) => total + counter.errors, 0),
      messagesReceived: counters.reduce(
        (total, counter) => total + counter.messagesReceived,
        0,
      ),
    }),
  };
}

export function captureRemoteTransportSnapshot(remote, client) {
  const transport = remote?.transport;
  if (!transport || typeof transport !== "object") {
    throw new Error("remote transport counters are unavailable");
  }
  return {
    capturedAtMs: Date.now(),
    client: normalizeClientCounters(client),
    server: {
      backpressureSkips: finiteCounter(transport.backpressureSkips),
      bufferedAmountBytes: finiteCounter(transport.bufferedAmountBytes),
      bytesSent: finiteCounter(transport.bytesSent),
      coalescedBroadcasts: finiteCounter(transport.coalescedBroadcasts),
      highWaterMarkBytes: finiteCounter(transport.highWaterMarkBytes),
      maxBufferedAmountBytes: finiteCounter(transport.maxBufferedAmountBytes),
      messagesSent: finiteCounter(transport.messagesSent),
      resyncSnapshotsSent: finiteCounter(transport.resyncSnapshotsSent),
      revision: finiteCounter(transport.revision),
      websocketClients: finiteCounter(remote.websocketClients),
    },
  };
}

export function summarizeRemoteTransport(before, after) {
  const durationMs = Math.max(1, after.capturedAtMs - before.capturedAtMs);
  const serverBytesDelta = counterDelta(
    before.server.bytesSent,
    after.server.bytesSent,
  );
  const serverMessagesDelta = counterDelta(
    before.server.messagesSent,
    after.server.messagesSent,
  );
  const clientBytesDelta = counterDelta(
    before.client.bytesReceived,
    after.client.bytesReceived,
  );
  const clientMessagesDelta = counterDelta(
    before.client.messagesReceived,
    after.client.messagesReceived,
  );
  const backpressureSkipsDelta = counterDelta(
    before.server.backpressureSkips,
    after.server.backpressureSkips,
  );
  const clientErrorsDelta = counterDelta(
    before.client.errors,
    after.client.errors,
  );
  const revisionDelta = counterDelta(
    before.server.revision,
    after.server.revision,
  );
  const highWaterMarkBytes = after.server.highWaterMarkBytes;
  const passed = Boolean(
    before.client.clientCount > 0 &&
    after.client.clientCount === before.client.clientCount &&
    before.client.errors === 0 &&
    after.client.errors === 0 &&
    before.server.websocketClients === before.client.clientCount &&
    after.server.websocketClients === after.client.clientCount &&
    serverBytesDelta > 0 &&
    serverMessagesDelta > 0 &&
    clientBytesDelta > 0 &&
    clientMessagesDelta > 0 &&
    clientErrorsDelta === 0 &&
    backpressureSkipsDelta === 0 &&
    revisionDelta > 0 &&
    after.server.bufferedAmountBytes <= highWaterMarkBytes,
  );
  return {
    after,
    backpressureSkipsDelta,
    before,
    bytesPerSecond: round((serverBytesDelta * 1_000) / durationMs),
    clientBytesDelta,
    clientErrorsDelta,
    clientMessagesDelta,
    durationMs,
    messagesPerSecond: round((serverMessagesDelta * 1_000) / durationMs),
    passed,
    revisionDelta,
    serverBytesDelta,
    serverMessagesDelta,
  };
}

export function summarizeCommandAcks(
  samples,
  { label, limitMs, minimumSamples = 20 },
) {
  const normalized = Array.isArray(samples)
    ? samples
        .map(Number)
        .filter((value) => Number.isFinite(value) && value >= 0)
        .map(round)
    : [];
  const sorted = [...normalized].sort((left, right) => left - right);
  const p95Ms = percentile(sorted, 0.95);
  return {
    averageMs: round(
      normalized.length
        ? normalized.reduce((sum, value) => sum + value, 0) / normalized.length
        : 0,
    ),
    label,
    limitMs,
    maximumMs: sorted.at(-1) ?? null,
    minimumMs: sorted.at(0) ?? null,
    minimumSamples,
    p50Ms: percentile(sorted, 0.5),
    p95Ms,
    passed:
      normalized.length >= minimumSamples && p95Ms !== null && p95Ms <= limitMs,
    sampleCount: normalized.length,
    samplesMs: normalized,
  };
}

function waitForSocketReady(socket, counter, timeoutMs) {
  return new Promise((resolve, reject) => {
    let opened = false;
    let received = false;
    let settled = false;
    const timer = setTimeout(() => {
      cleanup();
      socket.terminate();
      reject(new Error("remote transport observer did not receive a snapshot"));
    }, timeoutMs);
    const maybeResolve = () => {
      // onMessage stays attached for counting, so resolve (and attach the
      // runtime error listener) only once.
      if (settled || !opened || !received) return;
      settled = true;
      clearTimeout(timer);
      socket.off("open", onOpen);
      socket.off("error", onError);
      socket.on("error", onRuntimeError);
      resolve();
    };
    const onOpen = () => {
      opened = true;
      maybeResolve();
    };
    const onMessage = (data) => {
      counter.messagesReceived += 1;
      counter.bytesReceived += messageByteLength(data);
      received = true;
      maybeResolve();
    };
    const onError = (error) => {
      counter.errors += 1;
      cleanup();
      reject(error);
    };
    const onRuntimeError = () => {
      counter.errors += 1;
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("open", onOpen);
      socket.off("error", onError);
      socket.off("message", onMessage);
    };
    socket.on("open", onOpen);
    socket.on("message", onMessage);
    socket.on("error", onError);
  });
}

function closeSocket(socket) {
  if (socket.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.terminate();
      resolve();
    }, 1_000);
    socket.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.close();
  });
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function messageByteLength(data) {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (Array.isArray(data)) {
    return data.reduce((total, item) => total + messageByteLength(item), 0);
  }
  return Buffer.byteLength(String(data));
}

function normalizeClientCounters(client) {
  return {
    bytesReceived: finiteCounter(client?.bytesReceived),
    clientCount: finiteCounter(client?.clientCount),
    errors: finiteCounter(client?.errors),
    messagesReceived: finiteCounter(client?.messagesReceived),
  };
}

function finiteCounter(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`invalid transport counter: ${String(value)}`);
  }
  return number;
}

function counterDelta(before, after) {
  return Math.max(0, after - before);
}

function percentile(sorted, quantile) {
  if (!sorted.length) return null;
  const index = Math.max(0, Math.ceil(sorted.length * quantile) - 1);
  return sorted[index] ?? null;
}

function round(value) {
  return Math.round(Number(value) * 1_000) / 1_000;
}
