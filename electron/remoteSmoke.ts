import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { WebSocket } from "ws";
import type { RemoteServer } from "./remoteServer";

export type RemoteSmokeResult = {
  unauthorizedStatus: number;
  statusOk: boolean;
  commandOk: boolean;
  beatClockCommandOk: boolean;
  systemAudioCommandOk: boolean;
  systemAudioStopCommandOk: boolean;
  refreshLibraryCommandOk: boolean;
  autoplayCommandOk: boolean;
  visualOffsetCommandOk: boolean;
  queueNextCommandOk: boolean;
  reorderCommandOk: boolean;
  deleteMissingAssetCommandOk: boolean;
  partyModeCommandOk: boolean;
  providerOpsOk: boolean;
  trackProvidersOk: boolean;
  trackPregenerationOk: boolean;
  uploadSessionOk: boolean;
  uploadCancelMissingOk: boolean;
  uploadTokenSeparated: boolean;
  aiMockJobOk: boolean;
  aiMockCancelOk: boolean;
  eventModeRunOk: boolean;
  eventNoHardCutOk: boolean;
  websocketOk: boolean;
  selectedClipId: string | null;
  preEventSelectedClipId: string | null;
  postEventSelectedClipId: string | null;
};

export type RemoteSmokeOptions = {
  appRoot?: string;
  runtimeRoot?: string;
};

export async function runRemoteSmoke(
  remote: RemoteServer,
  options: RemoteSmokeOptions = {},
): Promise<RemoteSmokeResult> {
  const status = remote.status(true);
  const token = status.token ?? "";
  const sendRemoteCommand = (body: unknown) =>
    httpRequest(
      `http://127.0.0.1:${status.port}/api/remote/command?token=${token}`,
      "POST",
      body,
    );
  seedRemoteSmokeLibrary(options);
  const unauthorized = await httpRequest(
    `http://127.0.0.1:${status.port}/api/remote/status`,
    "GET",
  );
  const authorized = await httpRequest(
    `http://127.0.0.1:${status.port}/api/remote/status?token=${token}`,
    "GET",
  );
  const beatClockCommand = await sendRemoteCommand({
    command: "start-simulator",
  });
  const systemAudioCommand = await sendRemoteCommand({
    command: "start-system-audio",
  });
  const systemAudioStopCommand = await sendRemoteCommand({
    command: "stop-beatclock",
  });
  const refreshLibraryCommand = await sendRemoteCommand({
    command: "refresh-library",
  });
  const autoplayCommand = await sendRemoteCommand({
    command: "set-autoplay-enabled",
    enabled: true,
  });
  const visualOffsetCommand = await sendRemoteCommand({
    command: "set-visual-offset",
    value: -35,
  });
  const deleteMissingAssetCommand = await sendRemoteCommand({
    command: "delete-library-asset",
    assetId: "asset_remote_smoke_missing",
  });
  const partyModeCommand = await sendRemoteCommand({
    command: "set-party-mode",
    enabled: true,
    mode: "safe",
  });
  const providerOps = await httpRequest(
    `http://127.0.0.1:${status.port}/api/providers/status?token=${token}`,
    "GET",
  );
  const trackProviders = await httpRequest(
    `http://127.0.0.1:${status.port}/api/track-sources/status?token=${token}`,
    "GET",
  );
  const trackPregeneration = await httpRequest(
    `http://127.0.0.1:${status.port}/api/track-pregeneration/runs?token=${
      token
    }`,
    "GET",
  );
  const uploadSession = await httpRequest(
    `http://127.0.0.1:${status.port}/api/uploads/sessions?token=${token}`,
    "POST",
    {},
  );
  const uploadSessionPayload = uploadSession.json as {
    session?: { id?: string; uploadToken?: string; uploadPageUrl?: string };
  };
  const uploadedSessionStatus = await httpRequest(
    uploadSessionStatusUrl(status.port, uploadSessionPayload.session),
    "GET",
  );
  const uploadCancelMissing = await httpRequest(
    uploadCancelUrl(status.port, uploadSessionPayload.session, "file_missing"),
    "POST",
  );
  const aiMockJob = await httpRequest(
    `http://127.0.0.1:${status.port}/api/ai-video/jobs?token=${token}`,
    "POST",
    {
      prompt: "Cost-free runtime smoke video clip.",
      mock: true,
      confirmedCost: true,
      seconds: 12,
    },
  );
  const aiMockJobOk = await waitForAiJob(
    status.port,
    token,
    (aiMockJob.json as { job?: { id?: string } }).job?.id,
  );
  const cancellableAiMockJob = await httpRequest(
    `http://127.0.0.1:${status.port}/api/ai-video/jobs?token=${token}`,
    "POST",
    {
      prompt: "Cancelable cost-free runtime smoke video clip.",
      mock: true,
      confirmedCost: true,
      seconds: 30,
    },
  );
  const aiMockCancelOk = await cancelAiJobSmoke(
    status.port,
    token,
    (cancellableAiMockJob.json as { job?: { id?: string } }).job?.id,
  );
  const preEventStatus = await waitForPlayableStatus(status.port, token, 1);
  const eventModeRun = await httpRequest(
    `http://127.0.0.1:${status.port}/api/event-mode/runs?token=${token}`,
    "POST",
    {
      presetIds: ["club", "laser"],
      targetCount: 2,
      mock: true,
      confirmedCost: true,
      seconds: 12,
      trackContext: { genre: "Techno", bpm: 124 },
    },
  );
  const eventModeRunOk = await waitForEventRun(
    status.port,
    token,
    (eventModeRun.json as { run?: { id?: string } }).run?.id,
  );
  const postEventStatus = await waitForPlayableStatus(status.port, token, 2);
  const command = await sendRemoteCommand({ command: "next" });
  const queueSourceStatus = await waitForPlayableStatus(status.port, token, 2);
  const queueNextCommand = await sendRemoteCommand({
    command: "queue-next",
    clipId: queueNextSmokeClipId(queueSourceStatus.json),
  });
  const reorderSourceStatus = await waitForPlayableStatus(
    status.port,
    token,
    2,
  );
  const reorderCommand = await sendRemoteCommand(
    reorderSmokeCommand(reorderSourceStatus.json),
  );
  const websocketOk = await websocketSmoke(
    `ws://127.0.0.1:${status.port}/api/remote/socket?token=${token}`,
  );
  const selectedClipId =
    (command.json as { state?: { playerState?: { selectedClipId?: string } } })
      .state?.playerState?.selectedClipId ?? null;
  const preEventSelectedClipId =
    (
      preEventStatus.json as {
        playerState?: { selectedClipId?: string };
      }
    ).playerState?.selectedClipId ?? null;
  const postEventSelectedClipId =
    (
      postEventStatus.json as {
        playerState?: { selectedClipId?: string };
      }
    ).playerState?.selectedClipId ?? null;
  const result = {
    unauthorizedStatus: unauthorized.status,
    statusOk: Boolean((authorized.json as { ok?: boolean }).ok),
    commandOk: Boolean((command.json as { ok?: boolean }).ok),
    beatClockCommandOk: Boolean((beatClockCommand.json as { ok?: boolean }).ok),
    systemAudioCommandOk: Boolean(
      (systemAudioCommand.json as { ok?: boolean }).ok,
    ),
    systemAudioStopCommandOk: Boolean(
      (systemAudioStopCommand.json as { ok?: boolean }).ok,
    ),
    refreshLibraryCommandOk: Boolean(
      (refreshLibraryCommand.json as { ok?: boolean }).ok,
    ),
    autoplayCommandOk: Boolean((autoplayCommand.json as { ok?: boolean }).ok),
    visualOffsetCommandOk: Boolean(
      (visualOffsetCommand.json as { ok?: boolean }).ok,
    ),
    queueNextCommandOk: Boolean((queueNextCommand.json as { ok?: boolean }).ok),
    reorderCommandOk: Boolean((reorderCommand.json as { ok?: boolean }).ok),
    deleteMissingAssetCommandOk: Boolean(
      (deleteMissingAssetCommand.json as { ok?: boolean }).ok,
    ),
    partyModeCommandOk: Boolean((partyModeCommand.json as { ok?: boolean }).ok),
    providerOpsOk: providerOpsOk(providerOps.json),
    trackProvidersOk: trackProvidersOk(trackProviders.json),
    trackPregenerationOk: Boolean(
      (trackPregeneration.json as { ok?: boolean }).ok,
    ),
    uploadSessionOk: Boolean(
      (uploadSession.json as { ok?: boolean }).ok &&
      (uploadedSessionStatus.json as { ok?: boolean }).ok,
    ),
    uploadCancelMissingOk: uploadCancelMissing.status === 404,
    uploadTokenSeparated: uploadTokenSeparated(
      uploadSessionPayload.session,
      token,
    ),
    aiMockJobOk,
    aiMockCancelOk,
    eventModeRunOk,
    eventNoHardCutOk: preEventSelectedClipId === postEventSelectedClipId,
    websocketOk,
    selectedClipId,
    preEventSelectedClipId,
    postEventSelectedClipId,
  };

  assertRemoteSmoke(result);
  return result;
}

function assertRemoteSmoke(result: RemoteSmokeResult): void {
  if (
    result.unauthorizedStatus !== 401 ||
    !result.statusOk ||
    !result.commandOk ||
    !result.beatClockCommandOk ||
    !result.systemAudioCommandOk ||
    !result.systemAudioStopCommandOk ||
    !result.refreshLibraryCommandOk ||
    !result.autoplayCommandOk ||
    !result.visualOffsetCommandOk ||
    !result.queueNextCommandOk ||
    !result.reorderCommandOk ||
    !result.deleteMissingAssetCommandOk ||
    !result.partyModeCommandOk ||
    !result.providerOpsOk ||
    !result.trackProvidersOk ||
    !result.trackPregenerationOk ||
    !result.uploadSessionOk ||
    !result.uploadCancelMissingOk ||
    !result.uploadTokenSeparated ||
    !result.aiMockJobOk ||
    !result.aiMockCancelOk ||
    !result.eventModeRunOk ||
    !result.eventNoHardCutOk ||
    !result.websocketOk ||
    !result.preEventSelectedClipId ||
    !result.selectedClipId
  ) {
    throw new Error(`Remote smoke failed: ${JSON.stringify(result)}`);
  }
}

function uploadCancelUrl(
  port: number,
  session?: { id?: string; uploadToken?: string },
  fileId?: string,
): string {
  const id = encodeURIComponent(session?.id ?? "");
  const uploadToken = encodeURIComponent(session?.uploadToken ?? "");
  const encodedFileId = encodeURIComponent(fileId ?? "");
  return `http://127.0.0.1:${port}/api/uploads/${id}/files/${
    encodedFileId
  }/cancel?uploadToken=${uploadToken}`;
}

function uploadSessionStatusUrl(
  port: number,
  session?: { id?: string; uploadToken?: string },
): string {
  const id = encodeURIComponent(session?.id ?? "");
  const uploadToken = encodeURIComponent(session?.uploadToken ?? "");
  return `http://127.0.0.1:${port}/api/uploads/${id}?uploadToken=${uploadToken}`;
}

async function waitForEventRun(
  port: number,
  token: string,
  runId: string | undefined,
): Promise<boolean> {
  if (!runId) {
    return false;
  }

  for (let attempt = 0; attempt < 180; attempt += 1) {
    const response = await httpRequest(
      `http://127.0.0.1:${port}/api/event-mode/runs/${runId}?token=${token}`,
      "GET",
    );
    const status = (response.json as { run?: { status?: string } }).run?.status;

    if (status === "completed") {
      return true;
    }

    if (status === "error" || status === "cancelled") {
      return false;
    }

    await delay(500);
  }

  return false;
}

async function waitForPlayableStatus(
  port: number,
  token: string,
  minPlayableClips: number,
): Promise<{ status: number; json: unknown }> {
  let latest = await remoteStatus(port, token);

  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (playableClipIds(latest.json).length >= minPlayableClips) {
      return latest;
    }

    await httpRequest(
      `http://127.0.0.1:${port}/api/remote/command?token=${token}`,
      "POST",
      { command: "refresh-library" },
    );
    await delay(250);
    latest = await remoteStatus(port, token);
  }

  return latest;
}

function remoteStatus(
  port: number,
  token: string,
): Promise<{ status: number; json: unknown }> {
  return httpRequest(
    `http://127.0.0.1:${port}/api/remote/status?token=${token}`,
    "GET",
  );
}

function providerOpsOk(payload: unknown): boolean {
  const providers = (payload as { providers?: Array<{ id?: string }> })
    .providers;

  if (!Array.isArray(providers)) {
    return false;
  }

  const providerIds = new Set(providers.map((provider) => provider.id));
  return (
    providerIds.has("youtube") &&
    providerIds.has("pexels") &&
    providerIds.has("pixabay") &&
    providerIds.has("uploads") &&
    providerIds.has("ai-google")
  );
}

function trackProvidersOk(payload: unknown): boolean {
  const status = (
    payload as {
      ok?: boolean;
      status?: {
        manualSetlist?: { id?: string };
        shazamkit?: { id?: string; requiredAppService?: string };
        curatorLive?: { id?: string };
      };
    }
  ).status;

  return Boolean(
    (payload as { ok?: boolean }).ok &&
    status?.curatorLive?.id === "playlist-curator" &&
    status?.manualSetlist?.id === "manual-setlist" &&
    status?.shazamkit?.id === "shazamkit" &&
    status.shazamkit.requiredAppService === "ShazamKit",
  );
}

function seedRemoteSmokeLibrary(options: RemoteSmokeOptions): void {
  if (!options.appRoot || !options.runtimeRoot) {
    return;
  }

  const runtimeRoot = path.resolve(options.runtimeRoot);
  const cacheRoot = path.join(runtimeRoot, "cache", "assets");
  const databasePath = path.join(runtimeRoot, "library.sqlite3");
  const smokeClips = [
    { id: "asset_remote_smoke_a", title: "Remote Smoke Clip A" },
    { id: "asset_remote_smoke_b", title: "Remote Smoke Clip B" },
  ];

  fs.mkdirSync(cacheRoot, { recursive: true });

  const database = new DatabaseSync(databasePath);

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        config_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        source_hash TEXT NOT NULL UNIQUE,
        source_path TEXT NOT NULL,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        duration_seconds REAL NOT NULL DEFAULT 0,
        width INTEGER NOT NULL DEFAULT 0,
        height INTEGER NOT NULL DEFAULT 0,
        fps REAL NOT NULL DEFAULT 0,
        video_codec TEXT,
        audio_codec TEXT,
        container TEXT,
        brightness REAL NOT NULL DEFAULT 0,
        motion REAL NOT NULL DEFAULT 0,
        score REAL NOT NULL DEFAULT 0,
        quality_score REAL NOT NULL DEFAULT 0,
        analysis_version INTEGER NOT NULL DEFAULT 0,
        analyzed_at TEXT,
        fingerprint TEXT,
        duplicate_of TEXT,
        folder_id TEXT,
        proxy_path TEXT,
        poster_path TEXT,
        thumbnail_path TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS library_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS asset_analysis (
        asset_id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        quality_score REAL NOT NULL DEFAULT 0,
        loopability_score REAL NOT NULL DEFAULT 0,
        colorfulness REAL NOT NULL DEFAULT 0,
        contrast REAL NOT NULL DEFAULT 0,
        edge_density REAL NOT NULL DEFAULT 0,
        text_risk REAL NOT NULL DEFAULT 0,
        watermark_risk REAL NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL DEFAULT '[]',
        flags_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY,
        asset_id TEXT,
        provider_id TEXT NOT NULL,
        source_url TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS provider_blocklist (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(provider_id, kind, value)
      );
      CREATE TABLE IF NOT EXISTS provider_candidates (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        status TEXT NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(provider_id, external_id)
      );
      CREATE TABLE IF NOT EXISTS curator_runs (
        id TEXT PRIMARY KEY,
        style TEXT NOT NULL,
        status TEXT NOT NULL,
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        completed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS segments (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        start_seconds REAL NOT NULL,
        end_seconds REAL NOT NULL,
        duration_seconds REAL NOT NULL,
        kind TEXT NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS asset_tags (
        asset_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (asset_id, tag_id)
      );
      CREATE TABLE IF NOT EXISTS canonical_tracks (
        id TEXT PRIMARY KEY,
        canonical_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS track_identifiers (
        canonical_track_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        identifier_type TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (provider, identifier_type, value)
      );
      CREATE TABLE IF NOT EXISTS visual_asset_links (
        canonical_track_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        source TEXT NOT NULL,
        match_score REAL NOT NULL DEFAULT 1,
        created_from TEXT,
        context_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (canonical_track_id, asset_id, source)
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        asset_id TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        error_message TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        completed_at TEXT
      );
      INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
      VALUES ('uploads', 'Uploads', 'upload', 1, '{"local":true}');
      INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
      VALUES ('ai-google', 'Google AI Video', 'ai-video', 0, '{}');
      INSERT OR IGNORE INTO schema_migrations (version) VALUES (8);
    `);

    const insert = database.prepare(`
      INSERT OR REPLACE INTO assets (
        id, source_hash, source_path, title, provider_id, status,
        duration_seconds, width, height, fps, motion, score, quality_score,
        proxy_path, metadata_json, updated_at
      )
      VALUES (
        ?, ?, ?, ?, 'uploads', 'ready', 30, 1280, 720, 60, 0.2, 0.8, 0.8,
        ?, ?, CURRENT_TIMESTAMP
      )
    `);

    for (const clip of smokeClips) {
      const assetRoot = path.join(cacheRoot, clip.id);
      const proxyPath = path.join(assetRoot, "proxy.mp4");
      fs.mkdirSync(assetRoot, { recursive: true });
      fs.writeFileSync(proxyPath, `remote smoke proxy ${clip.id}`, {
        mode: 0o600,
      });
      insert.run(
        clip.id,
        `remote-smoke-${clip.id}`,
        proxyPath,
        clip.title,
        proxyPath,
        JSON.stringify({ effective_fps: 60, scene_cut_count: 3 }),
      );
    }
  } finally {
    database.close();
  }
}

function queueNextSmokeClipId(payload: unknown): string {
  const state = (
    payload as {
      playerState?: {
        selectedClipId?: string;
      };
    }
  ).playerState;
  const selectedClipId = state?.selectedClipId;
  const clipIds = playableClipIds(payload);
  const targetClip =
    clipIds.find((clipId) => clipId !== selectedClipId) ?? clipIds[0];

  return targetClip ?? "missing-queue-next-smoke";
}

function reorderSmokeCommand(payload: unknown): {
  beforeClipId: string | null;
  clipId: string;
  command: "reorder-clip";
} {
  const clipIds = playableClipIds(payload);

  return {
    command: "reorder-clip",
    clipId: clipIds[1] ?? clipIds[0] ?? "missing-reorder-smoke",
    beforeClipId: clipIds[0] ?? null,
  };
}

function playableClipIds(payload: unknown): string[] {
  const playlist =
    (
      payload as {
        playerState?: {
          playlist?: Array<{ id?: string; source?: string }>;
        };
      }
    ).playerState?.playlist ?? [];

  return playlist
    .filter((clip) => clip.source !== "diagnostic" && clip.id)
    .map((clip) => String(clip.id));
}

function uploadTokenSeparated(
  session: { uploadToken?: string; uploadPageUrl?: string } | undefined,
  remoteToken: string,
): boolean {
  return Boolean(
    session?.uploadToken &&
    session.uploadToken !== remoteToken &&
    session.uploadPageUrl &&
    !session.uploadPageUrl.includes(`token=${encodeURIComponent(remoteToken)}`),
  );
}

async function waitForAiJob(
  port: number,
  token: string,
  jobId: string | undefined,
): Promise<boolean> {
  if (!jobId) {
    return false;
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const response = await httpRequest(
      `http://127.0.0.1:${port}/api/ai-video/jobs/${jobId}?token=${token}`,
      "GET",
    );
    const status = (response.json as { job?: { status?: string } }).job?.status;

    if (status === "completed") {
      return true;
    }

    if (status === "error" || status === "cancelled") {
      return false;
    }

    await delay(500);
  }

  return false;
}

async function cancelAiJobSmoke(
  port: number,
  token: string,
  jobId: string | undefined,
): Promise<boolean> {
  if (!jobId) {
    return false;
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await readAiJobStatus(port, token, jobId);

    if (status === "running" || status === "queued") {
      break;
    }

    if (status === "completed" || status === "error") {
      return false;
    }

    await delay(100);
  }

  const cancelResponse = await httpRequest(
    `http://127.0.0.1:${port}/api/ai-video/jobs/${jobId}/cancel?token=${token}`,
    "POST",
  );

  if (!(cancelResponse.json as { ok?: boolean }).ok) {
    return false;
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await readAiJobStatus(port, token, jobId);

    if (status === "cancelled") {
      return true;
    }

    if (status === "completed" || status === "error") {
      return false;
    }

    await delay(100);
  }

  return false;
}

async function readAiJobStatus(
  port: number,
  token: string,
  jobId: string,
): Promise<string | undefined> {
  const response = await httpRequest(
    `http://127.0.0.1:${port}/api/ai-video/jobs/${jobId}?token=${token}`,
    "GET",
  );
  return (response.json as { job?: { status?: string } }).job?.status;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function httpRequest(
  url: string,
  method: "GET" | "POST",
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const payload = body ? JSON.stringify(body) : undefined;

  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      {
        method,
        headers: payload
          ? {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(payload),
            }
          : undefined,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        response.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf-8");
          resolve({
            status: response.statusCode ?? 0,
            json: raw ? JSON.parse(raw) : {},
          });
        });
      },
    );
    request.on("error", reject);

    if (payload) {
      request.write(payload);
    }

    request.end();
  });
}

async function websocketSmoke(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      resolve(false);
    }, 5000);

    socket.once("message", (message) => {
      clearTimeout(timer);
      const payload = JSON.parse(message.toString()) as { type?: string };
      socket.close();
      resolve(payload.type === "state");
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}
