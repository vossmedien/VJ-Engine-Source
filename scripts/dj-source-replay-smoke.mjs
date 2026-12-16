import fs from "node:fs/promises";
import path from "node:path";
import { root } from "./run-command.mjs";

const fixturePath = path.join(
  root,
  "fixtures",
  "dj",
  "generic-deck-replay.json",
);
const reportPath = path.join(
  root,
  "outputs",
  "smokes",
  "dj-source-replay.report.json",
);
const { GenericWebSocketDjSource } = await import(
  path.join(root, "dist-electron", "genericDjSources.js")
);
const frames = JSON.parse(await fs.readFile(fixturePath, "utf8"));
let now = 1_000;
const source = new GenericWebSocketDjSource({ now: () => now });
const checks = [];

for (const frame of frames) {
  now += Number(frame.advanceMs ?? 0);
  if (frame.decks) {
    source.ingest({
      clock: { bpm: 128, confidence: 0.95, phase: 0.25, running: true },
      decks: frame.decks,
      queue: [
        { artist: "DJ Test", title: "Track C" },
        { artist: "DJ Test", title: "Track D" },
      ],
      type: "snapshot",
    });
  }
  const status = await source.status();
  const failures = [];
  if (
    frame.expectConnected !== undefined &&
    status.connected !== frame.expectConnected
  ) {
    failures.push(`connected=${status.connected}`);
  }
  if (
    frame.expectCurrent !== undefined &&
    status.currentTrack?.title !== frame.expectCurrent
  ) {
    failures.push(`current=${status.currentTrack?.title ?? "none"}`);
  }
  if (
    frame.expectAudibleDecks !== undefined &&
    status.loadedTracks.filter((track) => track.isOnAir).length !==
      frame.expectAudibleDecks
  ) {
    failures.push(
      `audibleDecks=${status.loadedTracks.filter((track) => track.isOnAir).length}`,
    );
  }
  checks.push({
    connected: status.connected,
    current: status.currentTrack?.title ?? null,
    event: frame.event,
    failures,
    loadedDecks: status.loadedTracks.length,
    upcoming: status.upcomingTracks.length,
  });
}

const report = {
  checks,
  fixture: path.relative(root, fixturePath),
  generatedAt: new Date().toISOString(),
  ok: checks.every((check) => check.failures.length === 0),
  replayedEvents: checks.map((check) => check.event),
  source: "generic-websocket",
};
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
