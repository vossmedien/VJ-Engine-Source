import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  appendRuntimeLog,
  inspectPartyHardening,
  type RuntimePaths,
} from "./hardening";
import { createInitialPlayerState, reducePlayerState } from "./playerState";
import type { RemoteServerStatus } from "./remoteServer";

export function runHardeningSmoke(): Record<string, unknown> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-hardening-"));
  const paths = ensureSmokePaths(root);
  const logPath = path.join(paths.logs, "runtime.log");
  fs.writeFileSync(logPath, `${"x".repeat(2048)}\n`, { mode: 0o600 });

  const logRotation = appendRuntimeLog(paths, "hardening-smoke", {
    maxBytes: 512,
    maxFiles: 2,
  });
  const remote: RemoteServerStatus = {
    clientBuildId: "smoke",
    enabled: true,
    host: "127.0.0.1",
    port: 5188,
    localUrl: "http://127.0.0.1:5188/#/remote",
    lanUrl: "http://127.0.0.1:5188/#/remote",
    tokenRequired: true,
    transport: {
      backpressureSkips: 0,
      beatMessagesSent: 0,
      bufferedAmountBytes: 0,
      bytesSent: 0,
      coalescedBroadcasts: 0,
      controlMessagesSent: 0,
      deltaMessagesSent: 0,
      fullSnapshotsSent: 0,
      highWaterMarkBytes: 262_144,
      maxBufferedAmountBytes: 0,
      messagesSent: 0,
      protocolVersion: 1,
      resyncSnapshotsSent: 0,
      revision: 0,
    },
    websocketClients: 0,
  };
  const initial = createInitialPlayerState([]);
  const safe = reducePlayerState(initial, {
    type: "set-party-mode",
    mode: "safe",
    enabled: true,
  });
  const blocked = reducePlayerState(safe, {
    type: "set-provider-enabled",
    providerId: "youtube",
    enabled: true,
  });
  const lowResource = reducePlayerState(blocked, {
    type: "set-party-mode",
    mode: "lowResource",
    enabled: true,
  });
  const hardening = inspectPartyHardening(
    paths,
    lowResource,
    remote,
    logRotation,
  );

  fs.rmSync(root, { recursive: true, force: true });

  return {
    logRotated: logRotation.rotated,
    safeModeEnabled: lowResource.hardening.modes.safe,
    youtubeEnabled: lowResource.controls.providers.find(
      (provider) => provider.id === "youtube",
    )?.enabled,
    lowResourceInterval: lowResource.visual.settings.intervalBeats,
    healthOverall: hardening.health.overall,
    watchdogCount: hardening.watchdogs.length,
  };
}

function ensureSmokePaths(root: string): RuntimePaths {
  const paths = {
    root,
    cache: path.join(root, "cache"),
    logs: path.join(root, "logs"),
    temp: path.join(root, "temp"),
  };

  for (const runtimePath of Object.values(paths)) {
    fs.mkdirSync(runtimePath, { recursive: true });
  }

  return paths;
}
