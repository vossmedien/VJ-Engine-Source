import { spawnSync } from "node:child_process";
import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { EventModeRunStatus } from "./aiVideoJobs";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import type { SecureStorageAdapter } from "./curatorDeviceSession";
import type {
  EventSetSummary,
  EventSetVersion,
  SpotifyLiveStatus,
} from "./eventSetContracts";
import { DatabaseSync } from "./sqliteDatabase";

export const EVENT_SET_ID = "11111111-1111-4111-8111-111111111111";
export const EVENT_SET_VERSION_ID = "22222222-2222-4222-8222-222222222222";
export const EVENT_SET_ETAG = '"event-set-e2e-v1"';
export const TRACK_COUNT = 100;
export const POOL_COUNT = 24;

const ACCESS_TOKEN = `access-${"a".repeat(40)}`;
const REFRESH_TOKEN = `refresh-${"b".repeat(40)}`;
const NOW = "2026-07-14T12:00:00.000Z";

export class ReversibleSecureStorage implements SecureStorageAdapter {
  isEncryptionAvailable(): boolean {
    return true;
  }

  encryptString(value: string): Buffer {
    return Buffer.from([...value].reverse().join(""), "utf8");
  }

  decryptString(value: Buffer): string {
    return [...value.toString("utf8")].reverse().join("");
  }
}

export class EventSetContractServer {
  readonly preparationUpdates: Array<Record<string, unknown>> = [];
  readonly trackUpdates: Array<Record<string, unknown>> = [];
  readonly exchangeRequests: Array<Record<string, unknown>> = [];
  readonly playbackCommands: Array<Record<string, unknown>> = [];
  readonly idempotencyKeys: string[] = [];

  private readonly server = createServer((request, response) => {
    void this.handle(request, response).catch((error: unknown) => {
      writeJson(response, 500, {
        error: error instanceof Error ? error.message : "fixture_error",
      });
    });
  });
  private livePosition: number | null = 0;
  private unknownLive = false;
  private origin = "";

  async start(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = this.server.address() as AddressInfo;
    this.origin = `http://127.0.0.1:${address.port}`;
    return this.origin;
  }

  async stop(): Promise<void> {
    if (!this.server.listening) return;
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  baseUrl(): string {
    if (!this.origin) throw new Error("event_set_fixture_server_not_started");
    return this.origin;
  }

  setLivePosition(position: number): void {
    this.livePosition = position;
    this.unknownLive = false;
  }

  setUnknownLive(): void {
    this.unknownLive = true;
  }

  private async handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? "/", this.baseUrl());
    if (request.method === "POST" && url.pathname.endsWith("/auth/exchange")) {
      this.exchangeRequests.push(asObject(await readJson(request)));
      return writeJson(response, 200, tokenPayload());
    }
    if (request.method === "POST" && url.pathname.endsWith("/auth/refresh")) {
      return writeJson(response, 200, tokenPayload());
    }
    if (!authorized(request)) {
      return writeJson(response, 401, { error: "unauthorized" });
    }
    if (request.method === "GET" && url.pathname === "/api/vj/v1/event-sets") {
      return writeJson(response, 200, {
        contractVersion: 1,
        eventSets: [eventSetSummary()],
        nextCursor: null,
      });
    }
    if (
      request.method === "GET" &&
      url.pathname === `/api/vj/v1/event-sets/${EVENT_SET_ID}`
    ) {
      if (request.headers["if-none-match"] === EVENT_SET_ETAG) {
        response.writeHead(304).end();
        return;
      }
      response.setHeader("etag", EVENT_SET_ETAG);
      return writeJson(response, 200, eventSetVersion());
    }
    if (url.pathname === preparationPath() && request.method === "PUT") {
      this.preparationUpdates.push(asObject(await readJson(request)));
      return writeJson(response, 204, null);
    }
    if (
      url.pathname === `${preparationPath()}/tracks` &&
      request.method === "PATCH"
    ) {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || !key) {
        return writeJson(response, 400, { error: "idempotency_key_required" });
      }
      this.idempotencyKeys.push(key);
      this.trackUpdates.push(asObject(await readJson(request)));
      return writeJson(response, 204, null);
    }
    if (
      request.method === "GET" &&
      url.pathname === "/api/vj/v1/spotify/live"
    ) {
      return writeJson(response, 200, this.spotifyLive());
    }
    if (
      request.method === "POST" &&
      url.pathname === "/api/vj/v1/spotify/playback"
    ) {
      this.playbackCommands.push(asObject(await readJson(request)));
      return writeJson(response, 204, null);
    }
    if (request.method === "POST" && url.pathname.endsWith("/auth/logout")) {
      return writeJson(response, 204, null);
    }
    writeJson(response, 404, { error: "not_found" });
  }

  private spotifyLive(): SpotifyLiveStatus {
    if (this.unknownLive) {
      return liveStatus(unknownTrack(), null);
    }
    const position = this.livePosition ?? 0;
    return liveStatus(liveTrack(position), liveTrack(position + 1));
  }
}

export class DeterministicDiscovery {
  readonly cancelledRuns: string[] = [];

  private readonly runs = new Map<string, string>();
  private readonly linkedTracks = new Set<string>();
  private nextRun = 1;
  private pauseAt: number | null = null;

  constructor(private readonly databasePath: string) {}

  pauseAfter(completedTracks: number | null): void {
    this.pauseAt = completedTracks;
  }

  completedTrackCount(): number {
    return this.linkedTracks.size;
  }

  start = (request: CuratorRunRequest): CuratorRunStatus => {
    const trackId = structuredTrackId(request.sourceMetadata);
    if (!trackId.startsWith("track:event:")) {
      throw new Error("event_set_fixture_track_context_missing");
    }
    const id = `fixture-discovery-${this.nextRun++}`;
    this.runs.set(id, trackId);
    return discoveryRun(id, "running");
  };

  get = (runId: string): CuratorRunStatus | null => {
    const trackId = this.runs.get(runId);
    if (!trackId) return null;
    if (this.linkedTracks.has(trackId)) return discoveryRun(runId, "completed");
    if (this.pauseAt !== null && this.linkedTracks.size >= this.pauseAt) {
      return discoveryRun(runId, "running");
    }
    this.linkTrackAssets(trackId);
    this.linkedTracks.add(trackId);
    return discoveryRun(runId, "completed");
  };

  cancel = (runId: string): CuratorRunStatus | null => {
    if (!this.runs.has(runId)) return null;
    this.cancelledRuns.push(runId);
    return discoveryRun(runId, "cancelled");
  };

  private linkTrackAssets(trackId: string): void {
    const position = Math.max(0, Number(trackId.split(":").at(-1)) - 1);
    const first = position % POOL_COUNT;
    const second = (position + 7) % POOL_COUNT;
    const database = new DatabaseSync(this.databasePath);
    try {
      const insert = database.prepare(`
        INSERT OR IGNORE INTO visual_asset_links (
          canonical_track_id, asset_id, source, match_score, created_from
        ) VALUES (?, ?, 'pexels', ?, 'event-set-e2e')
      `);
      insert.run(trackId, assetId(first), 0.98);
      insert.run(trackId, assetId(second), 0.96);
    } finally {
      database.close();
    }
  }
}

function structuredTrackId(
  metadata: Record<string, unknown> | undefined,
): string {
  const links = metadata?.track_links;
  if (!Array.isArray(links)) return "";
  const first = links[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) return "";
  const value = (first as Record<string, unknown>).canonicalTrackId;
  return typeof value === "string" ? value : "";
}

export function prepareDecodableAssets(root: string): {
  databasePath: string;
  assetPaths: string[];
} {
  const mediaRoot = path.join(root, "e2e-assets");
  const databasePath = path.join(root, "library.sqlite3");
  fs.mkdirSync(mediaRoot, { recursive: true });
  const seed = path.join(mediaRoot, "asset-00.mp4");
  runMediaTool(resolveTool("ffmpeg"), [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=96x54:rate=12",
    "-t",
    "0.5",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    seed,
  ]);
  const assetPaths = Array.from({ length: POOL_COUNT }, (_, index) => {
    const target = path.join(
      mediaRoot,
      `asset-${String(index).padStart(2, "0")}.mp4`,
    );
    if (target !== seed) fs.copyFileSync(seed, target);
    return target;
  });
  createAssetRows(databasePath, assetPaths);
  return { databasePath, assetPaths };
}

export function verifyAssetsDecodable(assetPaths: string[]): void {
  const ffprobe = resolveTool("ffprobe");
  for (const assetPath of assetPaths) {
    const result = runMediaTool(ffprobe, [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=codec_type",
      "-of",
      "csv=p=0",
      assetPath,
    ]);
    if (!result.stdout.trim().includes("video")) {
      throw new Error(
        `event_set_asset_not_decodable:${path.basename(assetPath)}`,
      );
    }
  }
}

export function failedAiRun(): EventModeRunStatus {
  return {
    id: "fixture-ai-disabled",
    status: "error",
    presetIds: ["open"],
    prompts: [],
    jobIds: [],
    trackContext: {},
    seconds: 8,
    mock: false,
    estimatedCostUsd: 0,
    createdAt: NOW,
    error: "AI disabled in deterministic event-set E2E",
  };
}

export function eventSetSummary(): EventSetSummary {
  return {
    id: EVENT_SET_ID,
    title: "Deterministic 100 Track Event",
    vjBrief: "Energetic real-world party motion without overlays",
    status: "PUBLISHED",
    versionId: EVENT_SET_VERSION_ID,
    versionNumber: 1,
    trackCount: TRACK_COUNT,
    contentHash: "a".repeat(64),
    publishedAt: NOW,
    updatedAt: NOW,
  };
}

export function eventSetVersion(): EventSetVersion {
  return {
    contractVersion: 1,
    id: EVENT_SET_VERSION_ID,
    eventSetId: EVENT_SET_ID,
    versionNumber: 1,
    status: "PUBLISHED",
    sourceType: "playlist",
    sourceRefId: "fixture-playlist",
    prompt: null,
    vjBrief: "Energetic real-world party motion without overlays",
    trackCount: TRACK_COUNT,
    contentHash: "a".repeat(64),
    publishedAt: NOW,
    tracks: Array.from({ length: TRACK_COUNT }, (_, position) => ({
      id: uuidFor(position + 1000),
      position,
      canonicalKey: canonicalTrackId(position),
      recordingMbid: null,
      isrcs: [`DEZZZ26${String(position).padStart(5, "0")}`],
      trackName: `Event Track ${String(position + 1).padStart(3, "0")}`,
      artistName: `Event Artist ${String((position % 12) + 1).padStart(2, "0")}`,
      albumName: "Event Set E2E",
      originalYear: 2026,
      durationMs: 180_000,
      providerRefs: {
        spotify: {
          id: spotifyTrackId(position),
          uri: `spotify:track:${spotifyTrackId(position)}`,
        },
      },
      metadataProvenance: ["musicbrainz", "user-event-set"],
    })),
  };
}

export function canonicalTrackId(position: number): string {
  return `track:event:${String(position + 1).padStart(3, "0")}`;
}

function createAssetRows(databasePath: string, assetPaths: string[]): void {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY, source_path TEXT NOT NULL, proxy_path TEXT,
        provider_id TEXT NOT NULL, status TEXT NOT NULL, duplicate_of TEXT,
        quality_score REAL DEFAULT 0, score REAL DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);
    const insert = database.prepare(`
      INSERT INTO assets (
        id, source_path, proxy_path, provider_id, status, quality_score, score
      ) VALUES (?, ?, ?, 'local-e2e', 'ready', ?, ?)
    `);
    for (const [index, assetPath] of assetPaths.entries()) {
      insert.run(
        assetId(index),
        assetPath,
        assetPath,
        100 - index,
        100 - index,
      );
    }
  } finally {
    database.close();
  }
}

function liveStatus(
  current: SpotifyLiveStatus["current"],
  next: SpotifyLiveStatus["next"],
): SpotifyLiveStatus {
  return {
    current,
    next,
    progressMs: current ? 30_000 : null,
    isPlaying: Boolean(current),
    sourceTimestamp: new Date().toISOString(),
    device: { id: "fixture-device", name: "Fixture Spotify" },
    shuffle: false,
  };
}

function liveTrack(position: number): SpotifyLiveStatus["current"] {
  if (position < 0 || position >= TRACK_COUNT) return null;
  return {
    id: spotifyTrackId(position),
    uri: `spotify:track:${spotifyTrackId(position)}`,
    title: `Event Track ${String(position + 1).padStart(3, "0")}`,
    artists: [
      {
        id: `artist-${position % 12}`,
        name: `Event Artist ${(position % 12) + 1}`,
      },
    ],
    album: "Event Set E2E",
    durationMs: 180_000,
  };
}

function unknownTrack(): NonNullable<SpotifyLiveStatus["current"]> {
  return {
    id: "spotify-unknown",
    uri: "spotify:track:spotify-unknown",
    title: "Unexpected Encore",
    artists: [{ id: null, name: "Guest" }],
    album: null,
    durationMs: 180_000,
  };
}

function tokenPayload() {
  return {
    accessToken: ACCESS_TOKEN,
    accessTokenExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    refreshToken: REFRESH_TOKEN,
    tokenType: "Bearer",
    clientKind: "vj-engine",
    scopes: [
      "event-sets:read",
      "event-preparations:write",
      "spotify-live:read",
      "spotify-playback:control",
    ],
  };
}

function preparationPath(): string {
  return `/api/vj/v1/event-sets/${EVENT_SET_ID}/preparation`;
}

function authorized(request: IncomingMessage): boolean {
  return request.headers.authorization === `Bearer ${ACCESS_TOKEN}`;
}

function spotifyTrackId(position: number): string {
  return `spotify-event-${String(position + 1).padStart(3, "0")}`;
}

function uuidFor(index: number): string {
  const value = index.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${value}`;
}

function assetId(index: number): string {
  return `event-e2e-asset-${String(index).padStart(2, "0")}`;
}

function discoveryRun(
  id: string,
  status: CuratorRunStatus["status"],
): CuratorRunStatus {
  return {
    id,
    status,
    style: "event-set-e2e",
    providers: ["pexels"],
    createdAt: NOW,
    ...(status === "running" ? {} : { completedAt: NOW }),
  };
}

function resolveTool(name: "ffmpeg" | "ffprobe"): string {
  const homebrew = `/opt/homebrew/bin/${name}`;
  return fs.existsSync(homebrew) ? homebrew : name;
}

function runMediaTool(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      `${path.basename(command)} failed: ${result.stderr.trim()}`,
    );
  }
  return result;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const value = Buffer.concat(chunks).toString("utf8");
  return value ? (JSON.parse(value) as unknown) : {};
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("event_set_fixture_object_expected");
  }
  return value as Record<string, unknown>;
}

function writeJson(
  response: ServerResponse,
  status: number,
  payload: unknown,
): void {
  if (status === 204) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(payload));
}
