#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./run-command.mjs";

const options = parseArgs(process.argv.slice(2));
const moduleUrl = pathToFileURL(
  path.join(root, "dist-electron", "djLiveSources.js"),
).href;
const { VirtualDjSource } = await import(moduleUrl);
const source = new VirtualDjSource();
let status;

try {
  await source.setActive(true);
  await delay(options.settleMs);
  status = await source.status();
} finally {
  await source.setActive(false);
}

const networkControlReady =
  status.health === "ready" &&
  status.currentTrack?.sourceText === "VirtualDJ Network Control";
const oscReady =
  status.health === "ready" &&
  status.currentTrack?.sourceText?.startsWith("VirtualDJ OSC");
const historyReady =
  status.connected && status.currentTrack?.sourceText === "VirtualDJ history";
const checks = {
  installationDetected: status.available,
  currentTrackDetected: Boolean(status.currentTrack),
  livePathReady: oscReady || networkControlReady || historyReady,
  ...(options.requireOsc ? { oscReady } : {}),
  ...(options.requireNetworkControl ? { networkControlReady } : {}),
};
const report = {
  checks,
  generatedAt: new Date().toISOString(),
  mode: oscReady
    ? "osc"
    : networkControlReady
      ? "network-control"
      : historyReady
        ? "history"
        : "none",
  ok: Object.values(checks).every(Boolean),
  source: {
    connected: status.connected,
    error: status.error ?? null,
    health: status.health,
    installed: status.available,
    loadedDecks: status.loadedTracks.length,
    planTracks: status.upcomingTracks.length,
    track: status.currentTrack
      ? {
          artists: status.currentTrack.artists,
          confidence: status.currentTrack.confidence,
          sourceText: status.currentTrack.sourceText,
          title: status.currentTrack.title,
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
    reportJson: "outputs/smokes/virtualdj-live.report.json",
    requireNetworkControl: false,
    requireOsc: false,
    settleMs: 4_200,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--require-network-control") {
      options.requireNetworkControl = true;
      continue;
    }
    if (argument === "--require-osc") {
      options.requireOsc = true;
      continue;
    }
    if (argument === "--report-json") {
      options.reportJson = argv[index + 1] ?? options.reportJson;
      index += 1;
      continue;
    }
    if (argument === "--settle-ms") {
      const settleMs = Number(argv[index + 1]);
      if (!Number.isFinite(settleMs) || settleMs < 500) {
        throw new Error("settle-ms must be at least 500");
      }
      options.settleMs = settleMs;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }
  return options;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
