export function parseOutputMemorySoakArgs(argv) {
  const parsed = {
    allowBusyDiagnostic: false,
    capacityWaitMs: 0,
    clipCount: 32,
    clipDurationSeconds: 4,
    closeSettleMs: 750,
    holdMs: 1000,
    intervalBeats: 16,
    iterations: 24,
    keepData: false,
    maxDiskGrowthMb: 2048,
    maxGrowthMb: 1024,
    maxClipLoops: 8,
    maxRssMb: 4096,
    minFreeDiskMb: 4096,
    minPlaylist: 24,
    openSettleMs: 1500,
    preflightOnly: false,
    progressJsonl: "",
    recentWindow: 12,
    reportJson: "",
    sampleMs: 1000,
    startupTimeoutMs: 30_000,
    transitionMs: 800,
    warmupSamples: 5,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--allow-busy-diagnostic") {
      parsed.allowBusyDiagnostic = true;
    } else if (arg === "--capacity-wait-ms") {
      parsed.capacityWaitMs = boundedInt(
        argv[++index],
        1_000,
        1_800_000,
        parsed.capacityWaitMs,
      );
    } else if (arg === "--clip-count") {
      parsed.clipCount = boundedInt(argv[++index], 1, 120, parsed.clipCount);
    } else if (arg === "--clip-duration-seconds") {
      parsed.clipDurationSeconds = boundedInt(
        argv[++index],
        1,
        30,
        parsed.clipDurationSeconds,
      );
    } else if (arg === "--hold-ms") {
      parsed.holdMs = boundedInt(argv[++index], 0, 60_000, parsed.holdMs);
    } else if (arg === "--iterations") {
      parsed.iterations = boundedInt(
        argv[++index],
        1,
        5_000,
        parsed.iterations,
      );
    } else if (arg === "--keep-data") {
      parsed.keepData = true;
    } else if (arg === "--max-growth-mb") {
      parsed.maxGrowthMb = boundedInt(
        argv[++index],
        64,
        65536,
        parsed.maxGrowthMb,
      );
    } else if (arg === "--max-clip-loops") {
      parsed.maxClipLoops = boundedInt(
        argv[++index],
        1,
        8,
        parsed.maxClipLoops,
      );
    } else if (arg === "--max-disk-growth-mb") {
      parsed.maxDiskGrowthMb = boundedInt(
        argv[++index],
        64,
        65536,
        parsed.maxDiskGrowthMb,
      );
    } else if (arg === "--max-rss-mb") {
      parsed.maxRssMb = boundedInt(argv[++index], 256, 65536, parsed.maxRssMb);
    } else if (arg === "--min-playlist") {
      parsed.minPlaylist = boundedInt(
        argv[++index],
        1,
        120,
        parsed.minPlaylist,
      );
    } else if (arg === "--min-free-disk-mb") {
      parsed.minFreeDiskMb = boundedInt(
        argv[++index],
        256,
        1048576,
        parsed.minFreeDiskMb,
      );
    } else if (arg === "--recent-window") {
      parsed.recentWindow = boundedInt(
        argv[++index],
        1,
        120,
        parsed.recentWindow,
      );
    } else if (arg === "--progress-jsonl") {
      parsed.progressJsonl = String(argv[++index] ?? "");
    } else if (arg === "--preflight-only") {
      parsed.preflightOnly = true;
    } else if (arg === "--report-json") {
      parsed.reportJson = String(argv[++index] ?? "");
    } else if (arg === "--sample-ms") {
      parsed.sampleMs = boundedInt(argv[++index], 250, 10_000, parsed.sampleMs);
    } else if (arg === "--startup-timeout-ms") {
      parsed.startupTimeoutMs = boundedInt(
        argv[++index],
        1000,
        600_000,
        parsed.startupTimeoutMs,
      );
    } else if (arg === "--transition-ms") {
      parsed.transitionMs = boundedInt(
        argv[++index],
        360,
        8_000,
        parsed.transitionMs,
      );
    } else if (arg === "--warmup-samples") {
      parsed.warmupSamples = boundedInt(
        argv[++index],
        0,
        120,
        parsed.warmupSamples,
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  parsed.minPlaylist = Math.min(parsed.minPlaylist, parsed.clipCount);
  parsed.recentWindow = Math.min(parsed.recentWindow, parsed.clipCount - 1);
  return parsed;
}

export function outputMemorySoakUsage() {
  return `Usage: node scripts/output-memory-soak.mjs [options]

Long-gate options:
  --allow-busy-diagnostic       Run under load as rejected diagnostics only.
  --capacity-wait-ms <ms>       Wait for the default clean-host load limit.
  --clip-count <count>          Seed synthetic 60 fps clips (default: 32).
  --clip-duration-seconds <s>   Duration per synthetic clip (default: 4).
  --iterations <count>          Scheduler switches to complete (default: 24).
  --hold-ms <ms>                Playback time per switch (default: 1000).
  --transition-ms <ms>          Real native crossfade duration (360..8000).
  --sample-ms <ms>              Process/resource sampling interval.
  --warmup-samples <count>      Samples excluded from memory growth.
  --max-growth-mb <mb>          Post-warmup RSS growth budget.
  --max-rss-mb <mb>             Process-tree RSS ceiling.
  --min-free-disk-mb <mb>       Minimum free disk during the run.
  --max-disk-growth-mb <mb>     Runtime disk-growth ceiling.
  --progress-jsonl <path>       Truncate then append progress evidence.
  --report-json <path>          Write the final pass/fail JSON report.
  --preflight-only              Clear stale evidence and check clean capacity.
  --keep-data                   Preserve the temporary runtime on success.

This is a strict release gate: busy diagnostics,
VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE and relaxed load-limit overrides cannot
produce an accepted report. The post-warm-up
Control-window probe must register app-root, control-shell,
control-live-workspace, and control-live-runtime; their commit rates are
limited to 6/s, 2/s, 2/s, and 15/s.
Use --help to exit without checking host capacity or starting Electron.`;
}

function boundedInt(value, min, max, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, Math.floor(parsed)))
    : fallback;
}
