#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./run-command.mjs";

const reportArgument = process.argv.indexOf("--report-json");
const reportJson =
  reportArgument >= 0 && process.argv[reportArgument + 1]
    ? process.argv[reportArgument + 1]
    : "outputs/smokes/engine-dj-live.report.json";
const moduleUrl = pathToFileURL(
  path.join(root, "dist-electron", "djFilePlanSource.js"),
).href;
const { createFilePlanSources } = await import(moduleUrl);
const source = createFilePlanSources().find(({ id }) => id === "engine-dj");
if (!source) throw new Error("engine-dj source missing");

const status = await source.status();
const falseMetadataTracks = status.upcomingTracks.filter(
  (track) =>
    track.title.trim().toLowerCase() === "information" &&
    track.artists.length === 0 &&
    !track.uri,
);
const checks = {
  databaseDetected: Boolean(status.dataPath),
  databaseReadable: !status.error,
  installationDetected: status.available,
  noMetadataFalsePositives: falseMetadataTracks.length === 0,
};
const report = {
  checks,
  generatedAt: new Date().toISOString(),
  ok: Object.values(checks).every(Boolean),
  source: {
    dataPath: status.dataPath ?? null,
    error: status.error ?? null,
    health: status.health,
    installed: status.available,
    planTracks: status.upcomingTracks.length,
  },
};

const reportPath = path.resolve(root, reportJson);
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
