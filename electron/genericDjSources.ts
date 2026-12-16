import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, type RawData } from "ws";
import { withDjTrackIdentity } from "./djTrackIdentity";
import type {
  DjSourceId,
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

type GenericTrackPayload = {
  album?: unknown;
  artist?: unknown;
  bpm?: unknown;
  confidence?: unknown;
  durationMs?: unknown;
  genre?: unknown;
  id?: unknown;
  isrc?: unknown;
  isOnAir?: unknown;
  isPlaying?: unknown;
  progressMs?: unknown;
  key?: unknown;
  remix?: unknown;
  title?: unknown;
  uri?: unknown;
};

type GenericDeckPayload = GenericTrackPayload & {
  audible?: unknown;
  deck?: unknown;
  fader?: unknown;
  track?: GenericTrackPayload;
};

type GenericSnapshotPayload = {
  clock?: {
    bpm?: unknown;
    confidence?: unknown;
    phase?: unknown;
    running?: unknown;
  };
  current?: GenericTrackPayload | null;
  decks?: GenericDeckPayload[];
  queue?: GenericTrackPayload[];
  type?: unknown;
};

export function createGenericDjSources(): PlaybackTrackSource[] {
  return [new GenericWebSocketDjSource(), new NowPlayingFileSource()];
}

export class GenericWebSocketDjSource implements PlaybackTrackSource {
  readonly id = "generic-websocket";
  private active = false;
  private clock: PlaybackTrackSourceStatus["clock"];
  private currentTrack: TrackTimelineItem | null = null;
  private error = "";
  private lastMessageAt = 0;
  private loadedTracks: TrackTimelineItem[] = [];
  private pendingCurrent: { count: number; id: string } | null = null;
  private queue: TrackTimelineItem[] = [];
  private server: WebSocketServer | null = null;

  constructor(
    private readonly options: {
      now?: () => number;
      port?: number;
      token?: string;
    } = {},
  ) {}

  async setActive(active: boolean): Promise<void> {
    if (!active) {
      this.active = false;
      this.server?.clients.forEach((client) => client.terminate());
      this.server?.close();
      this.server = null;
      this.clock = undefined;
      this.lastMessageAt = 0;
      this.loadedTracks = [];
      this.pendingCurrent = null;
      this.queue = [];
      this.error = "";
      return;
    }
    if (this.active && this.server) return;
    this.active = true;
    const token = this.options.token ?? process.env.VJ_ENGINE_GENERIC_WS_TOKEN;
    const server = new WebSocketServer({
      host: "127.0.0.1",
      maxPayload: 256 * 1024,
      port: this.options.port ?? envPort("VJ_ENGINE_GENERIC_WS_PORT", 9875),
      verifyClient: token
        ? ({ req }: { req: IncomingMessage }) => requestToken(req.url) === token
        : undefined,
    });
    server.on("connection", (socket) => {
      socket.on("message", (data) => this.handleMessage(data));
    });
    server.on("error", (cause) => {
      this.error = publicError(cause, "generic_websocket_unavailable");
    });
    server.on("listening", () => {
      this.error = "";
    });
    this.server = server;
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const connected = this.now() - this.lastMessageAt < 15_000;
    const port =
      this.options.port ?? envPort("VJ_ENGINE_GENERIC_WS_PORT", 9875);
    return {
      available: this.active || connected,
      capabilities: {
        beatClock: true,
        currentTrack: true,
        loadedDecks: true,
        upcomingTracks: true,
      },
      clock: connected ? this.clock : undefined,
      confidence: connected ? (this.currentTrack?.confidence ?? 0.9) : 0,
      connected,
      currentTrack: connected ? this.currentTrack : null,
      error: this.error || undefined,
      health: this.error
        ? "error"
        : connected
          ? "ready"
          : this.active
            ? "idle"
            : "offline",
      id: this.id,
      kind: "network-player",
      loadedTracks: connected ? this.loadedTracks : [],
      name: "Generic WebSocket",
      running: Boolean(this.server),
      setupHint: `JSON-Snapshots an ws://127.0.0.1:${port}/vj senden.`,
      upcomingTracks: connected ? this.queue : [],
      updatedAt: this.lastMessageAt
        ? new Date(this.lastMessageAt).toISOString()
        : undefined,
    };
  }

  ingest(payload: unknown): boolean {
    if (!payload || typeof payload !== "object") return false;
    const snapshot = payload as GenericSnapshotPayload;
    if (snapshot.type && snapshot.type !== "snapshot") return false;
    const decks = (Array.isArray(snapshot.decks) ? snapshot.decks : [])
      .slice(0, 8)
      .map((deck) => deckSnapshot(deck))
      .filter((value): value is DeckSnapshot => Boolean(value));
    this.loadedTracks = decks.map((deck) => deck.track);
    this.queue = (Array.isArray(snapshot.queue) ? snapshot.queue : [])
      .slice(0, 250)
      .map((track, index) =>
        timelineTrack(this.id, track, "plan", undefined, index),
      )
      .filter((track): track is TrackTimelineItem => Boolean(track));
    const explicitCurrent = timelineTrack(this.id, snapshot.current, "current");
    const audibleDeck = [...decks]
      .filter((deck) => deck.audible)
      .sort(
        (left, right) =>
          Number(right.onAir) - Number(left.onAir) || right.fader - left.fader,
      )[0];
    const candidate = audibleDeck
      ? {
          ...audibleDeck.track,
          confidence: audibleDeck.onAir ? 0.95 : 0.9,
          isOnAir: audibleDeck.onAir,
          source: "current" as const,
          sourceText: audibleDeck.onAir
            ? "Generic deck on-air"
            : "Generic deck fader confirmed",
        }
      : explicitCurrent;
    if (candidate) this.confirmCurrent(candidate, Boolean(audibleDeck?.onAir));
    this.clock = clockSnapshot(snapshot.clock, this.now());
    this.lastMessageAt = this.now();
    this.error = "";
    return true;
  }

  private confirmCurrent(
    candidate: TrackTimelineItem,
    immediate: boolean,
  ): void {
    if (candidate.id === this.currentTrack?.id) {
      this.currentTrack = candidate;
      this.pendingCurrent = null;
      return;
    }
    if (immediate) {
      this.currentTrack = candidate;
      this.pendingCurrent = null;
      return;
    }
    this.pendingCurrent =
      this.pendingCurrent?.id === candidate.id
        ? { count: this.pendingCurrent.count + 1, id: candidate.id }
        : { count: 1, id: candidate.id };
    if (this.pendingCurrent.count >= 2) {
      this.currentTrack = candidate;
      this.pendingCurrent = null;
    }
  }

  private handleMessage(data: RawData): void {
    try {
      this.ingest(JSON.parse(data.toString()));
    } catch {
      this.error = "generic_websocket_invalid_json";
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

export class NowPlayingFileSource implements PlaybackTrackSource {
  readonly id = "generic-file";
  private active = false;
  private cached: { key: string; track: TrackTimelineItem | null } = {
    key: "",
    track: null,
  };

  constructor(
    private readonly filePath = process.env.VJ_ENGINE_NOW_PLAYING_FILE ||
      path.join(os.homedir(), "Documents", "VJ Engine", "now-playing.txt"),
  ) {}

  setActive(active: boolean): void {
    this.active = active;
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const stat = safeStat(this.filePath);
    const track = stat ? this.readTrack(stat) : null;
    return {
      available: Boolean(stat) || this.active,
      capabilities: { currentTrack: true, upcomingTracks: false },
      confidence: track ? 0.78 : 0,
      connected: Boolean(track),
      currentTrack: this.active ? track : null,
      health: track ? "ready" : this.active ? "needs-setup" : "offline",
      id: this.id,
      kind: "desktop-player",
      name: "Now Playing file",
      running: Boolean(track),
      setupHint:
        "now-playing.txt mit 'Artist - Titel' oder einem JSON-Track schreiben.",
      upcomingTracks: [],
      updatedAt: stat?.mtime.toISOString(),
    };
  }

  private readTrack(stat: fs.Stats): TrackTimelineItem | null {
    const key = `${stat.size}:${stat.mtimeMs}`;
    if (key === this.cached.key) return this.cached.track;
    try {
      const track = parseNowPlayingText(fs.readFileSync(this.filePath, "utf8"));
      this.cached = { key, track };
      return track;
    } catch {
      this.cached = { key, track: null };
      return null;
    }
  }
}

export function parseNowPlayingText(text: string): TrackTimelineItem | null {
  const cleanText = text.trim();
  if (!cleanText) return null;
  try {
    const payload = JSON.parse(cleanText) as GenericTrackPayload;
    return timelineTrack("generic-file", payload, "current");
  } catch {
    const [artist, ...titleParts] = cleanText
      .split(/\s+[\u2013\u2014-]\s+/u)
      .map((value) => value.trim());
    const title = titleParts.join(" - ") || artist;
    return timelineTrack(
      "generic-file",
      { artist: titleParts.length ? artist : "", title },
      "current",
    );
  }
}

type DeckSnapshot = {
  audible: boolean;
  fader: number;
  onAir: boolean;
  track: TrackTimelineItem;
};

function deckSnapshot(payload: GenericDeckPayload): DeckSnapshot | null {
  const deck = integer(payload.deck);
  const track = timelineTrack(
    "generic-websocket",
    payload.track ?? payload,
    "loaded-deck",
    deck,
  );
  if (!track) return null;
  const fader = clamp01(numberValue(payload.fader) ?? 0);
  const onAir = booleanValue(payload.audible) || booleanValue(payload.isOnAir);
  const playing =
    booleanValue(payload.track?.isPlaying) || booleanValue(payload.isPlaying);
  track.fader = fader;
  track.isOnAir = onAir;
  track.isPlaying = playing;
  return { audible: onAir || (playing && fader >= 0.15), fader, onAir, track };
}

function timelineTrack(
  providerId: DjSourceId,
  payload: GenericTrackPayload | null | undefined,
  source: TrackTimelineItem["source"],
  deck?: number,
  order?: number,
): TrackTimelineItem | null {
  if (!payload || typeof payload !== "object") return null;
  const title = clean(payload.title, 300);
  if (!title) return null;
  const artist = clean(payload.artist, 300);
  const providerTrackId = clean(payload.id, 500);
  const uri = clean(payload.uri, 2_000);
  return withDjTrackIdentity({
    album: clean(payload.album, 300) || undefined,
    artists: artist ? [artist] : [],
    bpm: rangedNumber(payload.bpm, 30, 300),
    confidence: rangedNumber(payload.confidence, 0, 1) ?? 0.9,
    deck,
    durationMs: positiveInteger(payload.durationMs),
    genre: clean(payload.genre, 100) || undefined,
    isrc: clean(payload.isrc, 32) || undefined,
    id: providerTrackId
      ? `${providerId}:${providerTrackId}`
      : `${providerId}:${hash(`${uri}:${artist}:${title}`)}`,
    isOnAir: booleanValue(payload.isOnAir),
    isPlaying: booleanValue(payload.isPlaying),
    progressMs: positiveInteger(payload.progressMs),
    providerId,
    providerTrackId: providerTrackId || undefined,
    musicalKey: clean(payload.key, 40) || undefined,
    remix: clean(payload.remix, 160) || undefined,
    source,
    sourceText:
      order === undefined
        ? "Generic local metadata"
        : `Plan position ${order + 1}`,
    title,
    uri: uri || undefined,
  });
}

function clockSnapshot(
  payload: GenericSnapshotPayload["clock"],
  now: number,
): PlaybackTrackSourceStatus["clock"] {
  const bpm = rangedNumber(payload?.bpm, 30, 300);
  if (!bpm) return undefined;
  return {
    bpm,
    confidence: rangedNumber(payload?.confidence, 0, 1) ?? 0.9,
    phase: rangedNumber(payload?.phase, 0, 1),
    running: booleanValue(payload?.running),
    source: "Generic WebSocket clock",
    updatedAt: new Date(now).toISOString(),
  };
}

function requestToken(url: string | undefined): string {
  try {
    return new URL(url ?? "", "ws://127.0.0.1").searchParams.get("token") ?? "";
  } catch {
    return "";
  }
}

function clean(value: unknown, maxLength: number): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).replace(/\s+/g, " ").trim().slice(0, maxLength)
    : "";
}

function numberValue(value: unknown): number | undefined {
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
}

function rangedNumber(
  value: unknown,
  minimum: number,
  maximum: number,
): number | undefined {
  const result = numberValue(value);
  return result !== undefined && result >= minimum && result <= maximum
    ? result
    : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  const result = numberValue(value);
  return result !== undefined && result >= 0 ? Math.round(result) : undefined;
}

function integer(value: unknown): number | undefined {
  const result = numberValue(value);
  return result !== undefined && Number.isInteger(result) ? result : undefined;
}

function booleanValue(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function envPort(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 && value < 65_536
    ? value
    : fallback;
}

function safeStat(filePath: string): fs.Stats | null {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

function hash(value: string): string {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 16);
}

function publicError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
