import fs from "node:fs/promises";
import path from "node:path";
import { processTreeSnapshot } from "./process-guard.mjs";

export const outputMemoryStabilityLimits = Object.freeze({
  maxCleanupRatio: 1.15,
  maxTrendMbPerMinute: 0.5,
});

export async function sampleOutputProcess(pid, runtimeRoot) {
  const snapshot = await processTreeSnapshot(pid);
  if (!snapshot) return null;
  const rssMb = Math.round((snapshot.rssKb / 1024) * 10) / 10;
  let nativeOutput = null;
  try {
    nativeOutput = JSON.parse(
      await fs.readFile(
        path.join(runtimeRoot, "logs", "native-output-status.json"),
        "utf8",
      ),
    );
  } catch {
    // Native output may not be selected on this operating system.
  }
  return {
    memory: { atMs: Date.now(), rssMb },
    performance: {
      atMs: Date.now(),
      cadence:
        nativeOutput?.running === true && nativeOutput.layers
          ? nativeOutput.layers
          : null,
      cpuPercent: Math.round(snapshot.cpuPercent * 10) / 10,
      cadenceUpdatedAt: nativeOutput?.updatedAt ?? null,
      decoderCount:
        nativeOutput?.running === true
          ? Number(nativeOutput.decoderCount) || 0
          : null,
      decoderPhase:
        nativeOutput?.running === true
          ? String(nativeOutput.decoderPhase ?? "unknown")
          : null,
      maxDecoderCount:
        nativeOutput?.running === true
          ? Number(nativeOutput.maxDecoderCount) || 0
          : null,
    },
  };
}

export function summarizeOutputMemory(
  samples,
  options,
  measurementStartIndex = 0,
) {
  const rssValues = samples.map((sample) => sample.rssMb);
  const first = rssValues.at(0) ?? 0;
  const last = rssValues.at(-1) ?? 0;
  const peak = rssValues.length ? Math.max(...rssValues) : 0;
  const warmupSampleCount = Math.min(
    Math.max(0, measurementStartIndex) + options.warmupSamples,
    samples.length,
  );
  const postWarmupSamples = samples.slice(warmupSampleCount);
  const postWarmupValues = postWarmupSamples.map((sample) => sample.rssMb);
  const postWarmupFirst = postWarmupValues.at(0) ?? last;
  const postWarmupLast = postWarmupValues.at(-1) ?? last;
  const postWarmupMin = postWarmupValues.length
    ? Math.min(...postWarmupValues)
    : postWarmupFirst;
  const postWarmupPeak = postWarmupValues.length
    ? Math.max(...postWarmupValues)
    : postWarmupFirst;

  return {
    deltaMb: rounded(last - first),
    endRssMb: last,
    maxGrowthMb: options.maxGrowthMb,
    maxRssMb: options.maxRssMb,
    peakRssMb: peak,
    postWarmupEndRssMb: postWarmupLast,
    postWarmupGrowthMb: rounded(postWarmupLast - postWarmupFirst),
    postWarmupMinRssMb: postWarmupMin,
    postWarmupPeakGrowthMb: rounded(
      Math.max(0, postWarmupPeak - postWarmupFirst),
    ),
    postWarmupPeakRssMb: postWarmupPeak,
    postWarmupSamples: postWarmupSamples.length,
    postWarmupStartRssMb: postWarmupFirst,
    sampleCount: samples.length,
    startRssMb: first,
    trendMbPerMinute: memoryTrendMbPerMinute(postWarmupSamples),
    measurementStartSample: Math.min(measurementStartIndex, samples.length),
    warmupSamples: warmupSampleCount,
  };
}

export function evaluateOutputMemoryStability(
  memory,
  cleanupRssMb,
  limits = outputMemoryStabilityLimits,
) {
  const postWarmupStartRssMb = requiredNumber(memory?.postWarmupStartRssMb);
  const trendMbPerMinute = requiredNumber(memory?.trendMbPerMinute);
  const normalizedCleanupRssMb = requiredNumber(cleanupRssMb);
  const maxCleanupRatio = requiredNumber(limits?.maxCleanupRatio);
  const maxTrendMbPerMinute = requiredNumber(limits?.maxTrendMbPerMinute);
  const inputsValid = [
    postWarmupStartRssMb,
    trendMbPerMinute,
    normalizedCleanupRssMb,
    maxCleanupRatio,
    maxTrendMbPerMinute,
  ].every(Number.isFinite);
  const rawCleanupRatio =
    inputsValid && postWarmupStartRssMb > 0
      ? normalizedCleanupRssMb / postWarmupStartRssMb
      : null;
  const cleanupRatio =
    rawCleanupRatio === null ? null : roundRate(rawCleanupRatio);
  const cleanupPassed =
    rawCleanupRatio !== null && rawCleanupRatio <= maxCleanupRatio;
  const trendPassed = inputsValid && trendMbPerMinute <= maxTrendMbPerMinute;

  return {
    cleanupPassed,
    cleanupRatio,
    cleanupRssMb: Number.isFinite(normalizedCleanupRssMb)
      ? normalizedCleanupRssMb
      : null,
    maxCleanupRatio: Number.isFinite(maxCleanupRatio) ? maxCleanupRatio : null,
    maxTrendMbPerMinute: Number.isFinite(maxTrendMbPerMinute)
      ? maxTrendMbPerMinute
      : null,
    passed: inputsValid && cleanupPassed && trendPassed,
    postWarmupStartRssMb: Number.isFinite(postWarmupStartRssMb)
      ? postWarmupStartRssMb
      : null,
    trendMbPerMinute: Number.isFinite(trendMbPerMinute)
      ? trendMbPerMinute
      : null,
    trendPassed,
  };
}

export function summarizeOutputSoakCoverage({
  cadenceRequired,
  holdMs,
  iterations,
  nativeCadence,
  postWarmupResourceSamples,
  sampleMs,
  warmupSamples,
}) {
  const expectedResourceSamples = Math.floor(
    (Math.max(0, iterations) * Math.max(0, holdMs)) / Math.max(1, sampleMs),
  );
  const expectedPostWarmupResourceSamples = Math.max(
    0,
    expectedResourceSamples - Math.max(0, warmupSamples),
  );
  const minimumPostWarmupResourceSamples = Math.max(
    2,
    Math.floor(expectedPostWarmupResourceSamples * 0.75),
  );
  const minimumCadenceSamples = cadenceRequired
    ? Math.max(1, Math.floor(Math.max(0, iterations) * 0.5))
    : 0;
  const cadenceSamples = Number(nativeCadence?.sampleCount) || 0;
  const steadyCadenceSamples = Number(nativeCadence?.steadySampleCount) || 0;
  const transitionCadenceSamples =
    Number(nativeCadence?.transitionSampleCount) || 0;
  const resourceSamples = Math.max(0, Number(postWarmupResourceSamples) || 0);
  const passed = Boolean(
    resourceSamples >= minimumPostWarmupResourceSamples &&
    (!cadenceRequired ||
      (cadenceSamples >= minimumCadenceSamples &&
        steadyCadenceSamples > 0 &&
        transitionCadenceSamples > 0)),
  );

  return {
    cadenceRequired: Boolean(cadenceRequired),
    cadenceSamples,
    expectedPostWarmupResourceSamples,
    expectedResourceSamples,
    minimumCadenceSamples,
    minimumPostWarmupResourceSamples,
    passed,
    postWarmupResourceSamples: resourceSamples,
    steadyCadenceSamples,
    transitionCadenceSamples,
  };
}

export function strictOutputSoakCapacityPassed(hostCapacity, runtimeCapacity) {
  return Boolean(
    hostCapacity &&
    hostCapacity.policy === "aggregate-cpu-v1" &&
    hostCapacity.sampleCount === 3 &&
    Number.isFinite(hostCapacity.cpuPercent) &&
    hostCapacity.cpuPercent >= 0 &&
    hostCapacity.cpuPercent < 80 &&
    hostCapacity.limit === 80 &&
    hostCapacity.busy === false &&
    hostCapacity.overridden === false &&
    runtimeCapacity &&
    runtimeCapacity.policy === "aggregate-cpu-v1" &&
    Number.isInteger(runtimeCapacity.sampleCount) &&
    runtimeCapacity.sampleCount > 0 &&
    Number.isFinite(runtimeCapacity.maxCpuPercent) &&
    runtimeCapacity.maxCpuPercent >= 0 &&
    runtimeCapacity.maxCpuPercent <= 100 &&
    runtimeCapacity.foreignBusySampleCount === 0 &&
    runtimeCapacity.overriddenSampleCount === 0 &&
    runtimeCapacity.limit === 80,
  );
}

export const controlReactCommitRateLimits = Object.freeze({
  "app-root": 6,
  "control-live-runtime": 15,
  "control-live-workspace": 2,
  "control-shell": 2,
});

export function evaluateControlReactCommitGate(reactCommits) {
  const expectedSurfaces = Object.keys(controlReactCommitRateLimits).sort();
  const registeredSurfaces = new Set(
    Array.isArray(reactCommits?.registeredSurfaces)
      ? reactCommits.registeredSurfaces.filter(
          (surface) => typeof surface === "string",
        )
      : [],
  );
  const measuredDurationMs = reactCommits?.measuredDurationMs;
  const measurementValid =
    typeof measuredDurationMs === "number" &&
    Number.isFinite(measuredDurationMs) &&
    measuredDurationMs >= 1_000;
  const missingRegisteredSurfaces = expectedSurfaces.filter(
    (surface) => !registeredSurfaces.has(surface),
  );
  const missingCountSurfaces = expectedSurfaces.filter((surface) => {
    const count = reactCommits?.bySurface?.[surface];
    return typeof count !== "number" || !Number.isFinite(count) || count < 0;
  });
  const rawRatesPerSecond = Object.fromEntries(
    expectedSurfaces.map((surface) => {
      const count = reactCommits?.bySurface?.[surface];
      return [
        surface,
        measurementValid &&
        typeof count === "number" &&
        Number.isFinite(count) &&
        count >= 0
          ? (count * 1_000) / measuredDurationMs
          : null,
      ];
    }),
  );
  const ratesPerSecond = Object.fromEntries(
    Object.entries(rawRatesPerSecond).map(([surface, rate]) => [
      surface,
      Number.isFinite(rate) ? roundRate(rate) : null,
    ]),
  );
  const overBudgetSurfaces = expectedSurfaces.filter((surface) => {
    const rate = rawRatesPerSecond[surface];
    return (
      !Number.isFinite(rate) || rate > controlReactCommitRateLimits[surface]
    );
  });

  return {
    expectedSurfaces,
    limitsPerSecond: controlReactCommitRateLimits,
    measuredDurationMs:
      Number.isFinite(measuredDurationMs) && measuredDurationMs >= 0
        ? measuredDurationMs
        : null,
    minimumMeasuredDurationMs: 1_000,
    missingCountSurfaces,
    missingRegisteredSurfaces,
    overBudgetSurfaces,
    passed:
      measurementValid &&
      missingRegisteredSurfaces.length === 0 &&
      missingCountSurfaces.length === 0 &&
      overBudgetSurfaces.length === 0,
    ratesPerSecond,
  };
}

function memoryTrendMbPerMinute(samples) {
  if (samples.length < 2) return 0;
  const firstAt = samples[0].atMs;
  const points = samples.map((sample) => ({
    x: (sample.atMs - firstAt) / 60_000,
    y: sample.rssMb,
  }));
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const denominator = points.reduce(
    (sum, point) => sum + (point.x - meanX) ** 2,
    0,
  );
  if (denominator === 0) return 0;
  const numerator = points.reduce(
    (sum, point) => sum + (point.x - meanX) * (point.y - meanY),
    0,
  );
  return rounded(numerator / denominator);
}

function rounded(value) {
  return Math.round(value * 10) / 10;
}

function requiredNumber(value) {
  return value === null || value === undefined || value === ""
    ? Number.NaN
    : Number(value);
}

function roundRate(value) {
  return Math.round(value * 1_000) / 1_000;
}
