#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { buildEventPromptPlans } from "../dist-electron/eventModePrompts.js";
import { SongContextLyricsEnricher } from "../dist-electron/songContextLyricsProvider.js";

const reportPath = path.resolve(
  argumentValue("--report-json") ||
    "outputs/smokes/lyrics-provider-live.report.json",
);
const requests = [];
const fetchImpl = async (input, init) => {
  const url = new URL(String(input));
  const response = await fetch(url, init);
  requests.push({ endpoint: url.pathname, status: response.status });
  return response;
};
const candidates = [
  liveContext({
    album: "Rick Astley",
    artist: "Rick Astley",
    durationMs: 214_000,
    title: "Never Gonna Give You Up",
  }),
  liveContext({
    album: "After Hours",
    artist: "The Weeknd",
    durationMs: 200_000,
    title: "Blinding Lights",
  }),
];
let enriched = null;
let selected = null;

for (const candidate of candidates) {
  const enricher = new SongContextLyricsEnricher();
  const [result] = await enricher.enrich([candidate], {
    enabled: true,
    blocking: true,
    fetchImpl,
    maxLookups: 1,
    minIntervalMs: 0,
    timeoutMs: 12_000,
  });
  if (result?.lyricsProvider === "lrclib") {
    enriched = result;
    selected = candidate;
    break;
  }
}

assert.ok(enriched, "No strict LRCLIB match returned a safe summary.");
assert.ok(selected);
assert.equal(enriched.contextSource, "lyrics-summary");
assert.equal(enriched.lyricsProvider, "lrclib");
assert.match(
  enriched.lyricsSummary,
  /^(Lyrics-derived visual themes|Instrumental track)/u,
);
assert.ok(enriched.lyricsSummary.length <= 520);
assert.ok(!enriched.lyricsSummary.includes("\n"));
assert.ok(enriched.summary.includes("Do not quote lyrics"));
const [promptPlan] = buildEventPromptPlans(
  ["club"],
  {
    artist: enriched.artist,
    contextSource: enriched.contextSource,
    contextSummary: enriched.contextSummary,
    lyricsSummary: enriched.lyricsSummary,
    title: enriched.title,
    trackId: enriched.trackId,
  },
  undefined,
  [],
  8,
);
assert.ok(promptPlan.prompt.includes(enriched.lyricsSummary));
assert.match(promptPlan.prompt, /do not quote lyrics/iu);
assert.ok(enriched.searchTerm.includes(enriched.lyricsSummary));

const report = {
  ok: true,
  checkedAt: new Date().toISOString(),
  provider: enriched.lyricsProvider,
  track: {
    album: selected.album,
    artist: selected.artist,
    durationMs: selected.durationMs,
    title: selected.title,
  },
  contextSource: enriched.contextSource,
  summary: enriched.lyricsSummary,
  summaryLength: enriched.lyricsSummary.length,
  rawLyricsPersisted: false,
  discoverySearchContainsSummary: true,
  aiPromptContainsSummary: true,
  promptNoQuoteGuard: true,
  requests,
};

await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
  mode: 0o600,
});
await fs.chmod(reportPath, 0o600);
console.log(JSON.stringify({ ...report, reportPath }, null, 2));

function liveContext({ album, artist, durationMs, title }) {
  return {
    album,
    artist,
    contextSource: "metadata",
    contextSummary: "music-driven visual mood",
    durationMs,
    id: `context-live-${slug(title)}`,
    lyricsSummary: "",
    position: 0,
    providerId: "spotify",
    searchTerm: `${title} ${artist}`,
    source: "current",
    summary: `Track: ${title}. Artist: ${artist}.`,
    title,
    trackId: `live:${slug(title)}`,
  };
}

function slug(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/(^-|-$)/gu, "");
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}
