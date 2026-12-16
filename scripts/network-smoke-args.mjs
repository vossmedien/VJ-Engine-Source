import path from "node:path";

export function parseNetworkSmokeArgs(
  argv,
  { root, supportedProviderIds = ["youtube", "pexels", "pixabay"] },
) {
  const parsed = {
    cacheQuotaMb: 256,
    dataDir: "",
    fetchTimeoutMs: 10_000,
    jointProviders: false,
    keepData: false,
    longrunTimeoutMs: 6 * 60 * 60 * 1000,
    maxDiskGrowthMb: 6144,
    maxRendererRssMb: 1536,
    maxRssMb: 4096,
    maxSteps: 12,
    maxStepsConfigured: false,
    minDurationSeconds: 5,
    minFreeDiskMb: 4096,
    minQualityScore: 0.35,
    pollMs: 1000,
    progressJsonl: "",
    providerTimeoutMs: 180_000,
    providers: ["youtube", "pexels", "pixabay"],
    reportJson: "",
    sampleMs: 1000,
    secondsPerProvider: 15,
    startStockPage: 0,
    startupTimeoutMs: 30_000,
    targetDurationSeconds: 0,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--cache-quota-mb") {
      parsed.cacheQuotaMb = boundedInt(
        argv[++index],
        0,
        8192,
        parsed.cacheQuotaMb,
      );
    } else if (arg === "--data-dir") {
      parsed.dataDir = inputDirectoryPath(argv[++index], root);
    } else if (arg === "--fetch-timeout-ms") {
      parsed.fetchTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        60_000,
        parsed.fetchTimeoutMs,
      );
    } else if (arg === "--joint-providers") {
      parsed.jointProviders = true;
    } else if (arg === "--keep-data") {
      parsed.keepData = true;
    } else if (arg === "--longrun-timeout-ms") {
      parsed.longrunTimeoutMs = boundedInt(
        argv[++index],
        60_000,
        12 * 60 * 60 * 1000,
        parsed.longrunTimeoutMs,
      );
    } else if (arg === "--max-disk-growth-mb") {
      parsed.maxDiskGrowthMb = boundedInt(
        argv[++index],
        256,
        65_536,
        parsed.maxDiskGrowthMb,
      );
    } else if (arg === "--max-rss-mb") {
      parsed.maxRssMb = boundedInt(argv[++index], 256, 65_536, parsed.maxRssMb);
    } else if (arg === "--max-renderer-rss-mb") {
      parsed.maxRendererRssMb = boundedInt(
        argv[++index],
        256,
        65_536,
        parsed.maxRendererRssMb,
      );
    } else if (arg === "--max-steps") {
      parsed.maxSteps = boundedInt(argv[++index], 1, 1000, parsed.maxSteps);
      parsed.maxStepsConfigured = true;
    } else if (arg === "--min-duration-seconds") {
      parsed.minDurationSeconds = boundedInt(
        argv[++index],
        1,
        900,
        parsed.minDurationSeconds,
      );
    } else if (arg === "--min-free-disk-mb") {
      parsed.minFreeDiskMb = boundedInt(
        argv[++index],
        512,
        65_536,
        parsed.minFreeDiskMb,
      );
    } else if (arg === "--min-quality-score") {
      parsed.minQualityScore = boundedFloat(
        argv[++index],
        0,
        1,
        parsed.minQualityScore,
      );
    } else if (arg === "--poll-ms") {
      parsed.pollMs = boundedInt(argv[++index], 100, 10_000, parsed.pollMs);
    } else if (arg === "--progress-jsonl") {
      parsed.progressJsonl = outputFilePath(argv[++index], root);
    } else if (arg === "--provider") {
      parsed.providers.push(cleanProvider(argv[++index]));
    } else if (arg === "--providers") {
      parsed.providers = String(argv[++index] ?? "")
        .split(",")
        .map(cleanProvider)
        .filter(Boolean);
    } else if (arg === "--provider-timeout-ms") {
      parsed.providerTimeoutMs = boundedInt(
        argv[++index],
        10_000,
        600_000,
        parsed.providerTimeoutMs,
      );
    } else if (arg === "--report-json") {
      parsed.reportJson = outputFilePath(argv[++index], root);
    } else if (arg === "--sample-ms") {
      parsed.sampleMs = boundedInt(argv[++index], 250, 10_000, parsed.sampleMs);
    } else if (arg === "--seconds-per-provider") {
      parsed.secondsPerProvider = boundedInt(
        argv[++index],
        5,
        600,
        parsed.secondsPerProvider,
      );
    } else if (arg === "--startup-timeout-ms") {
      parsed.startupTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        120_000,
        parsed.startupTimeoutMs,
      );
    } else if (arg === "--start-stock-page") {
      parsed.startStockPage = boundedInt(
        argv[++index],
        1,
        100,
        parsed.startStockPage || 1,
      );
    } else if (arg === "--target-duration-seconds") {
      parsed.targetDurationSeconds = boundedInt(
        argv[++index],
        1,
        12 * 60 * 60,
        parsed.targetDurationSeconds,
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  parsed.providers = [...new Set(parsed.providers.map(cleanProvider))].filter(
    Boolean,
  );

  if (!parsed.providers.length) {
    throw new Error("At least one provider is required.");
  }

  const supportedProviders = new Set(supportedProviderIds);
  for (const providerId of parsed.providers) {
    if (!supportedProviders.has(providerId)) {
      throw new Error(`Unsupported provider for network smoke: ${providerId}`);
    }
  }

  return parsed;
}

function outputFilePath(value, root) {
  const raw = String(value ?? "").trim();

  if (!raw) {
    return "";
  }

  return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
}

function inputDirectoryPath(value, root) {
  const raw = String(value ?? "").trim();

  if (!raw) {
    throw new Error("--data-dir requires a directory path.");
  }

  return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
}

function cleanProvider(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function boundedInt(value, min, max, fallback) {
  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, Math.floor(parsed)))
    : fallback;
}

function boundedFloat(value, min, max, fallback) {
  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, parsed))
    : fallback;
}
