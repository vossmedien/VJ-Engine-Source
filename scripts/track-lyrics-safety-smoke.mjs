#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ManualSetlistProvider } from "../dist-electron/manualSetlistProvider.js";
import { buildEventPromptPlans } from "../dist-electron/eventModePrompts.js";
import { buildTrackSongContexts } from "../dist-electron/songContextWorker.js";

const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-track-lyrics-"),
);
const omittedRawTail = "FULL_LYRICS_TAIL_SHOULD_NOT_PERSIST";
const longUnsafeInput = [
  "Release Track",
  "DJ Safety",
  "Dark Techno",
  "132 BPM",
  [
    "Lyrics summary: tense build-up and euphoric release",
    "safe warehouse mood ".repeat(80),
    omittedRawTail,
    "https://open.spotify.com/track/track123",
  ].join(" "),
].join(" | ");

try {
  const provider = new ManualSetlistProvider(runtimeRoot);
  const imported = provider.importText({
    label: "Lyrics safety smoke",
    text: longUnsafeInput,
  });

  assert.equal(imported.ok, true);

  const storedPath = path.join(runtimeRoot, "manual-setlist.json");
  const storedRaw = await fs.readFile(storedPath, "utf8");
  const stored = JSON.parse(storedRaw);
  const [track] = stored.tracks ?? [];

  assert.equal(track.contextSource, "lyrics-summary");
  assert.equal(track.providerId, "spotify");
  assert.match(track.sourceText, /Lyrics summary:/u);
  assert.match(track.sourceText, /spotify:track:track123/u);
  assert.ok(track.lyricsSummary.length <= 520);
  assert.ok(!storedRaw.includes(omittedRawTail));
  assert.ok(!storedRaw.includes("https://open.spotify.com/track/track123"));
  assert.ok(!storedRaw.includes("Lyrics:"));

  const [context] = buildTrackSongContexts({
    manualSetlist: provider.status(),
    liveSource: {
      id: "playlist-curator",
      connected: false,
      enabled: false,
      currentTrack: null,
      upcomingTracks: [],
    },
  });

  assert.equal(context.contextSource, "lyrics-summary");
  assert.ok(context.summary.includes("Do not quote lyrics"));
  assert.ok(!context.summary.includes(omittedRawTail));

  const [promptPlan] = buildEventPromptPlans(
    ["club"],
    {
      artist: context.artist,
      bpm: context.bpm,
      contextSource: context.contextSource,
      contextSummary: context.contextSummary,
      genre: context.genre,
      lyricsSummary: context.lyricsSummary,
      title: context.title,
      trackId: context.trackId,
    },
    undefined,
    [],
    8,
  );

  assert.ok(promptPlan.prompt.includes("do not quote lyrics"));
  assert.ok(!promptPlan.prompt.includes(omittedRawTail));
  assert.ok(!promptPlan.prompt.includes("https://open.spotify.com"));

  console.log(
    JSON.stringify(
      {
        ok: true,
        contextSource: context.contextSource,
        persistedSourceTextSafe: true,
        promptHasNoQuoteGuard: true,
        sourceTextLength: track.sourceText.length,
        summaryLength: track.lyricsSummary.length,
      },
      null,
      2,
    ),
  );
} finally {
  await fs.rm(runtimeRoot, { force: true, recursive: true });
}
