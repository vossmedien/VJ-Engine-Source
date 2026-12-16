export function parseLiveTrackCheckArgs(argv, env = process.env) {
  const parsed = {
    aiSeconds: 8,
    demoSetlistCount: 0,
    help: false,
    includeAi: false,
    includeDiscovery: true,
    keepImportedSetlist: false,
    maxTracks: 3,
    recognizeShazamKit: false,
    reportJson: "",
    requireCuratorLive: false,
    requireNoPlaylistDuplicates: false,
    requirePregenerationSourceCounts: [],
    requirePregenerationTaskCount: 0,
    requirePregenerationUniqueAssets: false,
    requireTrackLinkedPlaylist: false,
    setlistActiveIndex: null,
    setlistText: "",
    startPregeneration: false,
    token: env.VJ_ENGINE_REMOTE_TOKEN ?? "",
    url: env.VJ_ENGINE_REMOTE_URL ?? "",
    waitMs: 45_000,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") parsed.help = true;
    else if (arg === "--url") parsed.url = argv[++index] ?? "";
    else if (arg === "--token") parsed.token = argv[++index] ?? "";
    else if (arg === "--report-json") parsed.reportJson = argv[++index] ?? "";
    else if (arg === "--setlist-text") parsed.setlistText = argv[++index] ?? "";
    else if (arg === "--demo-setlist")
      parsed.demoSetlistCount = integer(argv[++index], 1, 10, 3);
    else if (arg === "--setlist-active-index")
      parsed.setlistActiveIndex = integer(argv[++index], 0, 249, 0);
    else if (arg === "--max-tracks")
      parsed.maxTracks = integer(argv[++index], 1, 10, 3);
    else if (arg === "--wait-ms")
      parsed.waitMs = integer(argv[++index], 1_000, 180_000, 45_000);
    else if (arg === "--ai-seconds")
      parsed.aiSeconds = integer(argv[++index], 3, 12, 8);
    else if (arg === "--keep-imported-setlist")
      parsed.keepImportedSetlist = true;
    else if (arg === "--recognize-shazamkit") parsed.recognizeShazamKit = true;
    else if (arg === "--include-ai") parsed.includeAi = true;
    else if (arg === "--no-discovery") parsed.includeDiscovery = false;
    else if (arg === "--start-pregeneration") parsed.startPregeneration = true;
    else if (arg === "--require-curator-live") parsed.requireCuratorLive = true;
    else if (arg === "--require-track-linked-playlist")
      parsed.requireTrackLinkedPlaylist = true;
    else if (arg === "--require-no-playlist-duplicates")
      parsed.requireNoPlaylistDuplicates = true;
    else if (arg === "--require-pregeneration-unique-assets")
      parsed.requirePregenerationUniqueAssets = true;
    else if (arg === "--require-pregeneration-task-count") {
      parsed.requirePregenerationTaskCount = integer(argv[++index], 1, 10, 1);
    } else if (arg === "--require-pregeneration-source-count") {
      parsed.requirePregenerationSourceCounts.push(
        sourceCount(argv[++index] ?? ""),
      );
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return parsed;
}

function sourceCount(value) {
  const [source, count] = value.split(":");
  if (!["current", "queue", "setlist", "recognized"].includes(source)) {
    throw new Error(`Invalid pregeneration source count: ${value}`);
  }
  return { source, count: integer(count, 1, 10, 1) };
}

function integer(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : fallback;
}
