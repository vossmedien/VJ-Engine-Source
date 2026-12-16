#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./run-command.mjs";

const options = parseArgs(process.argv.slice(2));
const moduleUrl = pathToFileURL(
  path.join(root, "dist-electron", "djaySource.js"),
).href;
const { DjaySource } = await import(moduleUrl);
const source = new DjaySource();
source.setActive(true);
const status = await source.status();
source.setActive(false);

const checks = {
  databaseDetected: Boolean(status.dataPath),
  databaseReadable: !status.error,
  installationDetected: status.available,
  ...(options.requireCurrentTrack
    ? { currentTrackDetected: Boolean(status.currentTrack) }
    : {}),
};
const report = {
  checks,
  generatedAt: new Date().toISOString(),
  ok: Object.values(checks).every(Boolean),
  source: {
    connected: status.connected,
    dataPath: status.dataPath ?? null,
    error: status.error ?? null,
    health: status.health,
    installed: status.available,
    queueTracks: status.upcomingTracks.length,
    running: status.running,
    track: status.currentTrack
      ? {
          artists: status.currentTrack.artists,
          confidence: status.currentTrack.confidence,
          deck: status.currentTrack.deck,
          sourceText: status.currentTrack.sourceText,
          title: status.currentTrack.title,
          uri: status.currentTrack.uri ?? null,
        }
      : null,
  },
};

const reportPath = path.resolve(root, options.reportJson);
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;

function parseArgs(argv) {
  const options = {
    reportJson: "outputs/smokes/djay-live.report.json",
    requireCurrentTrack: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--require-current-track") {
      options.requireCurrentTrack = true;
      continue;
    }
    if (argument === "--report-json") {
      options.reportJson = argv[index + 1] ?? options.reportJson;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }
  return options;
}
