#!/usr/bin/env node

const args = parseArgs(process.argv.slice(2));

if (args.help || !args.url) {
  printHelp();
  process.exit(args.help ? 0 : 2);
}

const target = parseRemoteTarget(args.url, args.token);
const report = await runPlaybackShuffleSmoke(target, args);

console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

async function runPlaybackShuffleSmoke(target, args) {
  const initialStatus = await readRemoteStatus(target);
  const initialState = initialStatus.playerState;
  const initialSettings = initialState?.visual?.settings ?? {};
  const playlist = initialState?.playlist ?? [];

  if (!Array.isArray(playlist) || playlist.length < args.minPlaylist) {
    return {
      ok: false,
      error: "playlist_too_small",
      minPlaylist: args.minPlaylist,
      playlistLength: Array.isArray(playlist) ? playlist.length : 0,
    };
  }

  const events = [];
  const recentClipIds = [];
  const recentAssetKeys = [];
  let ok = true;
  let error = null;

  try {
    await postRemoteCommand(target, {
      command: "set-shuffle-enabled",
      enabled: true,
    });
    await postRemoteCommand(target, {
      command: "set-autoplay-enabled",
      enabled: true,
    });

    for (let index = 0; index < args.iterations; index += 1) {
      const beatIndex = (index + 1) * args.intervalBeats;
      const switched = await postRemoteCommand(target, {
        beatIndex,
        command: "trigger-scheduler-switch",
        confidence: 0.98,
        nextSwitchBeat: beatIndex + args.intervalBeats,
        reason: "live playback shuffle smoke",
      });
      const state = switched.state?.playerState;
      const clip = selectedClip(state);

      if (!clip) {
        ok = false;
        error = "missing_selected_clip";
        break;
      }

      const assetKey = clip.assetId ?? clip.id;
      const duplicateClip = recentClipIds.includes(clip.id);
      const duplicateAsset = recentAssetKeys.includes(assetKey);

      events.push({
        assetKey,
        clipId: clip.id,
        duplicateAsset,
        duplicateClip,
        index: index + 1,
        title: clip.title,
      });

      if (duplicateClip || duplicateAsset) {
        ok = false;
        error = duplicateClip
          ? "recent_clip_repeated"
          : "recent_asset_repeated";
        break;
      }

      recentClipIds.unshift(clip.id);
      recentClipIds.splice(args.recentWindow);
      recentAssetKeys.unshift(assetKey);
      recentAssetKeys.splice(args.recentWindow);
    }
  } finally {
    await restoreSchedulerSettings(target, initialSettings);
  }

  const finalStatus = await readRemoteStatus(target);

  return {
    ok,
    error,
    build: finalStatus.remote?.clientBuildId ?? null,
    iterationsRequested: args.iterations,
    iterationsCompleted: events.length,
    playlistLength:
      finalStatus.playerState?.playlist?.length ?? playlist.length,
    recentWindow: args.recentWindow,
    selectedTitle: selectedClip(finalStatus.playerState)?.title ?? null,
    shuffleRestoredTo: Boolean(initialSettings.shuffle),
    autoplayRestoredTo: Boolean(initialSettings.enabled),
    events,
  };
}

async function restoreSchedulerSettings(target, initialSettings) {
  await postRemoteCommand(target, {
    command: "set-shuffle-enabled",
    enabled: Boolean(initialSettings.shuffle),
  });
  await postRemoteCommand(target, {
    command: "set-autoplay-enabled",
    enabled: Boolean(initialSettings.enabled),
  });
}

function selectedClip(state) {
  if (!state?.selectedClipId || !Array.isArray(state.playlist)) {
    return null;
  }

  return (
    state.playlist.find((clip) => clip.id === state.selectedClipId) ?? null
  );
}

function parseArgs(argv) {
  const parsed = {
    help: false,
    intervalBeats: 16,
    iterations: 24,
    minPlaylist: 20,
    recentWindow: 12,
    token: process.env.VJ_ENGINE_REMOTE_TOKEN ?? "",
    url: process.env.VJ_ENGINE_REMOTE_URL ?? "",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--") {
      continue;
    } else if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg === "--url") {
      parsed.url = argv[++index] ?? "";
    } else if (arg === "--token") {
      parsed.token = argv[++index] ?? "";
    } else if (arg === "--iterations") {
      parsed.iterations = clampInt(Number(argv[++index]), 1, 250, 24);
    } else if (arg === "--recent-window") {
      parsed.recentWindow = clampInt(Number(argv[++index]), 1, 100, 12);
    } else if (arg === "--min-playlist") {
      parsed.minPlaylist = clampInt(Number(argv[++index]), 1, 500, 20);
    } else if (arg === "--interval-beats") {
      parsed.intervalBeats = clampInt(Number(argv[++index]), 4, 512, 16);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return parsed;
}

function parseRemoteTarget(rawUrl, explicitToken) {
  const url = new URL(rawUrl);
  const token = explicitToken || url.searchParams.get("token") || "";

  if (!token) {
    throw new Error(
      "Missing remote token. Pass --token or include it in --url.",
    );
  }

  return {
    baseUrl: url.origin,
    token,
  };
}

async function readRemoteStatus(target) {
  return readJson(remoteUrl(target, "/api/remote/status"));
}

async function postRemoteCommand(target, payload) {
  const response = await fetch(remoteUrl(target, "/api/remote/command"), {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  return parseJsonResponse(response);
}

async function readJson(url) {
  return parseJsonResponse(await fetch(url));
}

async function parseJsonResponse(response) {
  const payload = await response.json();

  if (!response.ok || payload.ok === false) {
    throw new Error(
      `Remote request failed (${response.status}): ${JSON.stringify(payload)}`,
    );
  }

  return payload;
}

function remoteUrl(target, path) {
  const url = new URL(path, target.baseUrl);
  url.searchParams.set("token", target.token);
  return url;
}

function clampInt(value, min, max, fallback) {
  return Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.floor(value)))
    : fallback;
}

function printHelp() {
  console.log(`Usage:
  node scripts/live-playback-shuffle-smoke.mjs --url <remote-url>

Options:
  --token <token>             Override token from URL or env
  --iterations <count>        Scheduler switches to trigger, default 24
  --recent-window <count>     Clip/asset repeat window, default 12
  --min-playlist <count>      Minimum playlist length, default 20
  --interval-beats <beats>    Beat step per switch, default 16`);
}
