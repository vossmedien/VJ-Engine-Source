import {
  isControlDebuggerTarget,
  waitForDebuggerClient,
} from "./electron-cdp-client.mjs";

export async function startControlLongTaskProbe({
  assertActive = () => undefined,
  port,
  timeoutMs = 20_000,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() < deadline) {
    assertActive();
    let client = null;
    try {
      client = await waitForDebuggerClient({
        port,
        predicate: isControlDebuggerTarget,
        timeoutMs: Math.min(5_000, Math.max(1, deadline - Date.now())),
      });
      assertActive();
      await client.send(
        "Runtime.enable",
        {},
        Math.min(10_000, Math.max(1, deadline - Date.now())),
      );
      const evaluation = await client.send(
        "Runtime.evaluate",
        {
          expression: `(() => {
      if (window.__vjPerformanceProbe?.eventLoopTimer) {
        clearInterval(window.__vjPerformanceProbe.eventLoopTimer);
      }
      window.__vjPerformanceProbe?.observer?.disconnect?.();
      const probe = {
        entries: [],
        eventLoopDelays: [],
        eventLoopIntervalMs: 50,
        reactCommits: {
          bySurface: {},
          registeredSurfaces: [],
          total: 0,
        },
        supported: false,
      };
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            probe.entries.push({
              attribution: (entry.attribution ?? []).map((item) => ({
                containerId: item.containerId ?? "",
                containerName: item.containerName ?? "",
                containerSrc: item.containerSrc ?? "",
                containerType: item.containerType ?? "",
                name: item.name ?? "",
              })),
              duration: entry.duration,
              name: entry.name,
              startTime: entry.startTime,
            });
            if (probe.entries.length > 10000) probe.entries.shift();
          }
        });
        observer.observe({ type: "longtask", buffered: false });
        probe.observer = observer;
        probe.startedAt = performance.now();
        let previousTimerAt = probe.startedAt;
        probe.eventLoopTimer = setInterval(() => {
          const now = performance.now();
          probe.eventLoopDelays.push(Math.max(
            0,
            now - previousTimerAt - probe.eventLoopIntervalMs,
          ));
          if (probe.eventLoopDelays.length > 100000) {
            probe.eventLoopDelays.shift();
          }
          previousTimerAt = now;
        }, probe.eventLoopIntervalMs);
        probe.supported = true;
      } catch {}
      window.__vjPerformanceProbe = probe;
      window.dispatchEvent(new Event("vj-performance-probe-start"));
      return { supported: probe.supported };
    })()`,
          returnByValue: true,
        },
        Math.min(10_000, Math.max(1, deadline - Date.now())),
      );
      if (evaluation?.result?.value?.supported) {
        return client;
      }
      lastError = "Chromium Long Tasks API is unavailable";
    } catch (error) {
      assertActive();
      lastError = error instanceof Error ? error.message : String(error);
    }
    client?.close();
    await delay(250);
  }

  assertActive();
  throw new Error(`control performance probe did not start: ${lastError}`);
}

export async function waitForControlRendererReady({
  assertActive = () => undefined,
  port,
  timeoutMs = 20_000,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastObservation = null;
  while (Date.now() < deadline) {
    assertActive();
    let client = null;
    try {
      client = await waitForDebuggerClient({
        port,
        predicate: isControlDebuggerTarget,
        timeoutMs: Math.min(5_000, Math.max(1, deadline - Date.now())),
      });
      assertActive();
      await client.send(
        "Runtime.enable",
        {},
        Math.min(5_000, Math.max(1, deadline - Date.now())),
      );
      const evaluation = await client.send(
        "Runtime.evaluate",
        {
          expression: `(() => ({
            bridgeReady: Boolean(window.vjEngine?.updateBeatClockState),
            documentReady: document.readyState === "complete",
            rootReady: Boolean(document.getElementById("root")?.childElementCount),
          }))()`,
          returnByValue: true,
        },
        Math.min(5_000, Math.max(1, deadline - Date.now())),
      );
      const readiness = evaluation?.result?.value ?? {};
      lastObservation = readiness;
      if (
        readiness.bridgeReady &&
        readiness.documentReady &&
        readiness.rootReady
      ) {
        return readiness;
      }
    } catch (error) {
      // The page or debugger may reload while the renderer starts.
      assertActive();
      lastObservation = {
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      client?.close();
    }
    await delay(250);
  }
  assertActive();
  throw new Error(
    `control renderer did not become ready: ${JSON.stringify(lastObservation ?? {})}`,
  );
}

export async function readLongTaskProbe(client) {
  const evaluation = await client.send("Runtime.evaluate", {
    expression: `(() => ({
      entries: window.__vjPerformanceProbe?.entries ?? [],
      eventLoopDelays: window.__vjPerformanceProbe?.eventLoopDelays ?? [],
      eventLoopIntervalMs: window.__vjPerformanceProbe?.eventLoopIntervalMs ?? null,
      measuredDurationMs: window.__vjPerformanceProbe?.startedAt
        ? performance.now() - window.__vjPerformanceProbe.startedAt
        : 0,
      reactCommits: window.__vjPerformanceProbe?.reactCommits ?? null,
      timeOrigin: performance.timeOrigin,
    }))()`,
    returnByValue: true,
  });
  const longTasks = summarizeLongTasks(
    evaluation?.result?.value?.entries ?? [],
    evaluation?.result?.value?.timeOrigin,
  );
  return {
    ...longTasks,
    eventLoopDelay: summarizeEventLoopDelay(
      evaluation?.result?.value?.eventLoopDelays ?? [],
      evaluation?.result?.value?.eventLoopIntervalMs,
      evaluation?.result?.value?.measuredDurationMs,
    ),
    reactCommits: summarizeReactCommits(
      evaluation?.result?.value?.reactCommits,
      evaluation?.result?.value?.measuredDurationMs,
    ),
  };
}

export function summarizeReactCommits(value, measuredDurationMs = 0) {
  const raw = value && typeof value === "object" ? value : {};
  const bySurface = Object.fromEntries(
    Object.entries(raw.bySurface ?? {})
      .filter(
        ([surface, count]) =>
          typeof surface === "string" &&
          surface.trim() &&
          Number.isFinite(Number(count)) &&
          Number(count) >= 0,
      )
      .map(([surface, count]) => [surface, Math.floor(Number(count))])
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  const registeredSurfaces = [
    ...new Set(
      (Array.isArray(raw.registeredSurfaces) ? raw.registeredSurfaces : [])
        .filter((surface) => typeof surface === "string" && surface.trim())
        .map((surface) => surface.trim()),
    ),
  ].sort();
  const durationMs = Math.max(0, Number(measuredDurationMs) || 0);
  const total =
    Number.isFinite(Number(raw.total)) && Number(raw.total) >= 0
      ? Math.floor(Number(raw.total))
      : Object.values(bySurface).reduce((sum, count) => sum + count, 0);

  return {
    bySurface,
    measuredDurationMs: round(durationMs),
    ratePerSecond: durationMs > 0 ? round(total / (durationMs / 1_000)) : null,
    registeredSurfaces,
    total,
  };
}

export function summarizeEventLoopDelay(
  samples,
  intervalMs = null,
  measuredDurationMs = 0,
) {
  const normalized = samples
    .map(Number)
    .filter((value) => Number.isFinite(value) && value >= 0)
    .map(round);
  const sorted = [...normalized].sort((left, right) => left - right);
  return {
    intervalMs: Number.isFinite(Number(intervalMs))
      ? round(Number(intervalMs))
      : null,
    maxDelayMs: sorted.at(-1) ?? null,
    measuredDurationMs: round(Number(measuredDurationMs) || 0),
    over50ms: normalized.filter((value) => value > 50).length,
    over100ms: normalized.filter((value) => value > 100).length,
    p50DelayMs: percentile(sorted, 0.5),
    p95DelayMs: percentile(sorted, 0.95),
    sampleCount: normalized.length,
  };
}

export function summarizeLongTasks(entries, timeOrigin = null) {
  const normalized = entries
    .map((entry) => normalizeLongTask(entry, timeOrigin))
    .filter(Boolean);
  const durations = normalized.map((entry) => entry.durationMs);
  return {
    count: normalized.length,
    entriesOver100ms: normalized
      .filter((entry) => entry.durationMs > 100)
      .sort((left, right) => right.durationMs - left.durationMs)
      .slice(0, 50),
    entriesOver100msTruncated: Math.max(
      0,
      durations.filter((duration) => duration > 100).length - 50,
    ),
    maxDurationMs: round(durations.length ? Math.max(...durations) : 0),
    over100ms: durations.filter((duration) => duration > 100).length,
    totalDurationMs: round(
      durations.reduce((total, duration) => total + duration, 0),
    ),
  };
}

function normalizeLongTask(entry, timeOrigin) {
  const raw = typeof entry === "object" && entry !== null ? entry : {};
  const duration = Number(
    typeof entry === "object" && entry !== null ? raw.duration : entry,
  );
  if (!Number.isFinite(duration) || duration < 0) return null;
  const startTime = Number(raw.startTime);
  const origin = Number(timeOrigin);
  return {
    atEpochMs:
      Number.isFinite(origin) && Number.isFinite(startTime)
        ? Math.round(origin + startTime)
        : null,
    attribution: Array.isArray(raw.attribution) ? raw.attribution : [],
    durationMs: round(duration),
    name: typeof raw.name === "string" ? raw.name : "",
    startTimeMs: Number.isFinite(startTime) ? round(startTime) : null,
  };
}

function percentile(sorted, quantile) {
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil(sorted.length * quantile) - 1)] ?? null;
}

function round(value) {
  return Math.round(value * 1_000) / 1_000;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
