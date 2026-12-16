#!/usr/bin/env node
import { loadEnvLocal } from "./env-local.mjs";
import { parseLiveTrackCheckArgs } from "./live-track-check-args.mjs";
import { printHelp } from "./live-track-check-help.mjs";
import {
  pregenerationHasUniqueAssets,
  pregenerationSourceCountChecks,
  summarizePregeneration,
} from "./live-track-check-pregeneration.mjs";
import {
  summarizePlaylistDuplicates,
  summarizePlaylistTrackLinks,
} from "./live-track-check-playlist.mjs";
import { recognizeShazamKit } from "./live-track-check-shazam.mjs";
import { writeLiveTrackCheckReport } from "./live-track-check-report.mjs";

loadEnvLocal();
const args = parseLiveTrackCheckArgs(process.argv.slice(2));
if (args.help || !args.url) {
  printHelp();
  process.exit(args.help ? 0 : 2);
}
const target = remoteTarget(args.url, args.token);
const original = await readJson(target, "/api/track-sources/status");
let temporarySet = false;
let report;
try {
  temporarySet = await importTemporarySet(target, args);
  if (args.setlistActiveIndex !== null && temporarySet) {
    await postJson(target, "/api/track-sources/manual-setlist/active", {
      index: args.setlistActiveIndex,
    });
  }
  const recognition = args.recognizeShazamKit
    ? await recognizeShazamKit(target, postJson)
    : null;
  const pregeneration = args.startPregeneration
    ? await prepareTracks(target, args)
    : null;
  const [sources, remote] = await Promise.all([
    readJson(target, "/api/track-sources/status"),
    readJson(target, "/api/remote/status"),
  ]);
  report = buildReport({ args, pregeneration, recognition, remote, sources });
} finally {
  if (temporarySet && !args.keepImportedSetlist) {
    await restoreSet(target, original.status?.manualSetlist);
  }
}
await writeLiveTrackCheckReport(args.reportJson, report);
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

async function importTemporarySet(target, options) {
  const text = options.setlistText || demoSet(options.demoSetlistCount);
  if (!text) return false;
  const response = await postJson(target, "/api/track-sources/manual-setlist", {
    label: "Live check temporary set",
    text,
  });
  if (!response.result?.ok)
    throw new Error(response.result?.error ?? "setlist_import_failed");
  return true;
}

async function restoreSet(target, setlist) {
  await requestJson(target, "/api/track-sources/manual-setlist", {
    method: "DELETE",
  });
  if (!Array.isArray(setlist?.tracks) || !setlist.tracks.length) return;
  const text = setlist.tracks
    .map((track) =>
      [
        track.title ?? "",
        Array.isArray(track.artists) ? track.artists.join(", ") : "",
        track.genre ?? "",
        track.bpm ? `${track.bpm} BPM` : "",
        track.lyricsSummary ? `Summary: ${track.lyricsSummary}` : "",
      ].join(" | "),
    )
    .join("\n");
  await postJson(target, "/api/track-sources/manual-setlist", {
    label: setlist.sourceLabel ?? "Restored set",
    text,
  });
  if (typeof setlist.activeIndex === "number") {
    await postJson(target, "/api/track-sources/manual-setlist/active", {
      index: setlist.activeIndex,
    });
  }
}

async function prepareTracks(target, options) {
  const started = await postJson(target, "/api/track-pregeneration/runs", {
    aiSeconds: options.aiSeconds,
    confirmedCost: options.includeAi,
    includeAi: options.includeAi,
    includeDiscovery: options.includeDiscovery,
    maxTracks: options.maxTracks,
    mock: true,
  });
  const id = started.run?.id;
  if (!id) throw new Error(started.error ?? "pregeneration_start_failed");
  const deadline = Date.now() + options.waitMs;
  let run = started.run;
  while (run?.status === "running" && Date.now() < deadline) {
    await delay(1_000);
    run = (await readJson(target, `/api/track-pregeneration/runs/${id}`)).run;
  }
  return {
    includeAi: options.includeAi,
    requestedMaxTracks: options.maxTracks,
    run,
  };
}

function buildReport({ args, pregeneration, recognition, remote, sources }) {
  const status = sources.status ?? {};
  const contexts = status.songContexts ?? [];
  const player = remote.playerState ?? {};
  const links = summarizePlaylistTrackLinks(player);
  const duplicates = summarizePlaylistDuplicates(player);
  const preparation = summarizePregeneration(pregeneration, contexts.length);
  const curatorReady = Boolean(
    status.curatorLive?.connected && status.curatorLive?.enabled,
  );
  const sourceReady = Boolean(
    status.curatorLive?.currentTrack ||
    status.manualSetlist?.count ||
    status.shazamkitRecognizedTrack,
  );
  const checks = {
    sourceReady,
    songContextReady: contexts.length > 0,
    ...(args.requireCuratorLive ? { curatorLiveReady: curatorReady } : {}),
    ...(args.requireTrackLinkedPlaylist
      ? { trackLinked: links.currentTrackLinked }
      : {}),
    ...(args.requireNoPlaylistDuplicates
      ? { noDuplicates: duplicates.duplicateCount === 0 }
      : {}),
    ...(args.requirePregenerationTaskCount
      ? {
          pregenerationTaskCount:
            preparation.taskCount >= args.requirePregenerationTaskCount,
        }
      : {}),
    ...(args.requirePregenerationUniqueAssets
      ? {
          uniquePreparationAssets: pregenerationHasUniqueAssets(pregeneration),
        }
      : {}),
    ...(args.requirePregenerationSourceCounts.length
      ? pregenerationSourceCountChecks(
          pregeneration,
          args.requirePregenerationSourceCounts,
        )
      : {}),
    ...(recognition
      ? { shazamRecognition: Boolean(recognition.result?.ok) }
      : {}),
  };
  return {
    ok: Object.values(checks).every(Boolean),
    checks,
    curatorLive: {
      connected: Boolean(status.curatorLive?.connected),
      current: status.curatorLive?.currentTrack?.title ?? null,
      enabled: Boolean(status.curatorLive?.enabled),
      next: status.curatorLive?.upcomingTracks?.[0]?.title ?? null,
    },
    manualSet: {
      activeIndex: status.manualSetlist?.activeIndex ?? null,
      count: status.manualSetlist?.count ?? 0,
    },
    playlistDuplicates: duplicates,
    playlistTrackLinks: links,
    preparation: pregeneration
      ? { ...pregeneration, summary: preparation }
      : null,
    shazam: recognition?.result ?? null,
    songContextCount: contexts.length,
  };
}

function remoteTarget(input, explicitToken) {
  const url = new URL(input);
  const fragment = new URLSearchParams(
    url.hash.replace(/^#(?:\/remote)?\??/u, ""),
  );
  const token =
    explicitToken ||
    url.searchParams.get("token") ||
    fragment.get("token") ||
    "";
  if (!token) throw new Error("remote_token_required");
  return { baseUrl: url.origin, token };
}

function readJson(target, pathname) {
  return requestJson(target, pathname);
}

function postJson(target, pathname, body, timeoutMs = 10_000) {
  return requestJson(target, pathname, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
    timeoutMs,
  });
}

async function requestJson(target, pathname, options = {}) {
  const url = new URL(pathname, target.baseUrl);
  url.searchParams.set("token", target.token);
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 10_000,
  );
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const payload = await response.json();
    if (!response.ok || payload.ok === false)
      throw new Error(payload.error ?? `http_${response.status}`);
    return payload;
  } finally {
    clearTimeout(timeout);
  }
}

function demoSet(count) {
  return Array.from(
    { length: count },
    (_, index) =>
      `Live Check ${index + 1} | Test Artist ${index + 1} | Dance | ${120 + index} BPM`,
  ).join("\n");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
