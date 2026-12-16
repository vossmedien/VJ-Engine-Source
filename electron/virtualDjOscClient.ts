import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { Client as OscClient, Server as OscServer } from "node-osc";
import { withDjTrackIdentity } from "./djTrackIdentity";
import type {
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

const CONNECTION_FRESHNESS_MS = 5_000;
const FADER_CONFIRMATION_INTERVAL_MS = 100;
const SUBSCRIPTIONS = [
  "get_title",
  "get_artist",
  "get_bpm",
  "get_position",
  "get_volume",
  "get_beat_bar",
  "play",
  "is_audible",
  "loaded",
] as const;

export type VirtualDjOscConfig = {
  inputPort: number;
  responsePort: number;
};

export type VirtualDjOscSnapshot = {
  clock?: PlaybackTrackSourceStatus["clock"];
  connected: boolean;
  currentTrack: TrackTimelineItem | null;
  error?: string;
  loadedTracks: TrackTimelineItem[];
  running: boolean;
  updatedAt?: string;
};

type MutableDeck = {
  artist: string;
  beatPhase?: number;
  bpm?: number;
  deck: number;
  fader: number;
  isOnAir: boolean;
  isPlaying: boolean;
  loaded: boolean;
  position?: number;
  title: string;
};

export class VirtualDjOscClient {
  private active = false;
  private client: OscClient | null = null;
  private currentTrack: TrackTimelineItem | null = null;
  private decks = new Map<number, MutableDeck>();
  private error = "";
  private lastMessageAt = 0;
  private pendingCurrent: {
    count: number;
    id: string;
    observedAt: number;
  } | null = null;
  private sandboxed = false;
  private server: OscServer | null = null;
  private startedAt = 0;

  constructor(
    readonly config: VirtualDjOscConfig,
    private readonly now: () => number = Date.now,
  ) {}

  async start(): Promise<void> {
    if (this.active && this.server) return;
    this.active = true;
    this.startedAt = this.now();
    try {
      const server = new OscServer(this.config.responsePort, "127.0.0.1");
      server.on("message", (message: unknown[]) => this.ingest(message));
      server.on("error", (cause: Error) => {
        this.error = publicError(cause, "virtualdj_osc_response_unavailable");
      });
      server.on("listening", () => this.subscribe());
      this.server = server;
      this.client = new OscClient("127.0.0.1", this.config.inputPort);
      this.error = "";
    } catch (cause) {
      this.error = publicError(cause, "virtualdj_osc_unavailable");
      this.closeSockets();
    }
  }

  stop(): void {
    this.active = false;
    this.unsubscribe();
    this.closeSockets();
    this.currentTrack = null;
    this.decks.clear();
    this.lastMessageAt = 0;
    this.pendingCurrent = null;
    this.sandboxed = false;
    this.startedAt = 0;
    this.error = "";
  }

  shouldUseFallback(): boolean {
    return (
      this.active &&
      this.startedAt > 0 &&
      this.now() - this.startedAt >= CONNECTION_FRESHNESS_MS &&
      this.now() - this.lastMessageAt >= CONNECTION_FRESHNESS_MS
    );
  }

  snapshot(): VirtualDjOscSnapshot {
    const connected =
      this.lastMessageAt > 0 &&
      this.now() - this.lastMessageAt < CONNECTION_FRESHNESS_MS;
    const loadedTracks = connected
      ? [...this.decks.values()]
          .filter((deck) => deck.loaded && deck.title)
          .sort((left, right) => left.deck - right.deck)
          .map((deck) => deckTrack(deck, "loaded-deck"))
      : [];
    const currentDeck = this.currentTrack?.deck
      ? this.decks.get(this.currentTrack.deck)
      : undefined;
    return {
      clock:
        connected && currentDeck?.bpm
          ? {
              bpm: currentDeck.bpm,
              confidence: currentDeck.beatPhase === undefined ? 0.86 : 0.97,
              phase: currentDeck.beatPhase,
              running: currentDeck.isPlaying,
              source: "VirtualDJ OSC",
              updatedAt: new Date(this.lastMessageAt).toISOString(),
            }
          : undefined,
      connected,
      currentTrack: connected ? this.currentTrack : null,
      error: this.error || undefined,
      loadedTracks,
      running: Boolean(this.server),
      updatedAt: this.lastMessageAt
        ? new Date(this.lastMessageAt).toISOString()
        : undefined,
    };
  }

  ingest(message: unknown[]): boolean {
    const [rawAddress, ...args] = message;
    if (typeof rawAddress !== "string") return false;
    const address = rawAddress.replace(/\/\([^/]+\)/gu, "");
    const deckMatch = address.match(/^\/vdj\/deck\/(\d+)\/(.+)$/iu);
    if (!deckMatch) {
      if (/^\/vdj\/sandbox$/iu.test(address)) {
        this.sandboxed = booleanValue(args[0]) === true;
        this.touch();
        if (!this.sandboxed) this.selectCurrent();
        return true;
      }
      return false;
    }
    const deckNumber = Number(deckMatch[1]);
    if (!Number.isInteger(deckNumber) || deckNumber < 1 || deckNumber > 4) {
      return false;
    }
    const verb = deckMatch[2].toLowerCase();
    let deck = this.decks.get(deckNumber) ?? emptyDeck(deckNumber);
    if (verb.endsWith("get_title")) {
      const title = clean(args[0]);
      if (title !== deck.title) {
        deck = {
          ...emptyDeck(deckNumber),
          fader: deck.fader,
          isOnAir: deck.isOnAir,
          isPlaying: deck.isPlaying,
          loaded: deck.loaded,
          title,
        };
      }
    } else if (verb.endsWith("get_artist")) {
      deck.artist = clean(args[0]);
    } else if (verb.endsWith("get_bpm")) {
      deck.bpm = rangedNumber(args[0], 30, 300);
    } else if (verb.endsWith("get_position")) {
      deck.position = rangedNumber(args[0], 0, 1);
    } else if (verb.endsWith("get_volume")) {
      deck.fader = rangedNumber(args[0], 0, 1) ?? 0;
    } else if (verb.endsWith("get_beat_bar")) {
      deck.beatPhase = rangedNumber(args[0], 0, 1);
    } else if (verb.endsWith("is_audible")) {
      deck.isOnAir = booleanValue(args[0]) === true;
    } else if (verb.endsWith("play")) {
      deck.isPlaying = booleanValue(args[0]) === true;
    } else if (verb.endsWith("loaded")) {
      deck.loaded = booleanValue(args[0]) === true;
    } else {
      return false;
    }
    this.decks.set(deckNumber, deck);
    this.touch();
    this.selectCurrent();
    return true;
  }

  private selectCurrent(): void {
    if (this.sandboxed) return;
    const candidate = [...this.decks.values()]
      .filter(
        (deck) =>
          deck.loaded &&
          Boolean(deck.title) &&
          (deck.isOnAir || (deck.isPlaying && deck.fader >= 0.15)),
      )
      .sort(
        (left, right) =>
          Number(right.isOnAir) - Number(left.isOnAir) ||
          right.fader - left.fader,
      )[0];
    if (!candidate) return;
    const track = deckTrack(candidate, "current");
    if (track.id === this.currentTrack?.id) {
      this.currentTrack = track;
      this.pendingCurrent = null;
      return;
    }
    if (candidate.isOnAir) {
      this.currentTrack = track;
      this.pendingCurrent = null;
      return;
    }
    const now = this.now();
    if (this.pendingCurrent?.id !== track.id) {
      this.pendingCurrent = { count: 1, id: track.id, observedAt: now };
      return;
    }
    if (now - this.pendingCurrent.observedAt < FADER_CONFIRMATION_INTERVAL_MS) {
      return;
    }
    this.pendingCurrent = {
      count: this.pendingCurrent.count + 1,
      id: track.id,
      observedAt: now,
    };
    if (this.pendingCurrent.count >= 2) {
      this.currentTrack = track;
      this.pendingCurrent = null;
    }
  }

  private subscribe(): void {
    for (let deck = 1; deck <= 4; deck += 1) {
      for (const verb of SUBSCRIPTIONS) {
        this.send(`/vdj/subscribe/deck/${deck}/${verb}`);
        this.send(`/vdj/query/deck/${deck}/${verb}`);
      }
    }
    this.send("/vdj/subscribe/sandbox");
    this.send("/vdj/query/sandbox");
  }

  private unsubscribe(): void {
    if (!this.client) return;
    for (let deck = 1; deck <= 4; deck += 1) {
      for (const verb of SUBSCRIPTIONS) {
        this.send(`/vdj/unsubscribe/deck/${deck}/${verb}`);
      }
    }
    this.send("/vdj/unsubscribe/sandbox");
  }

  private send(address: string): void {
    this.client?.send(address, () => undefined);
  }

  private touch(): void {
    this.lastMessageAt = this.now();
    this.error = "";
  }

  private closeSockets(): void {
    this.server?.close();
    this.client?.close();
    this.server = null;
    this.client = null;
  }
}

export function readVirtualDjOscConfig(
  basePath: string,
): VirtualDjOscConfig | null {
  const settingsPath = path.join(basePath, "settings.xml");
  try {
    const parsed = new XMLParser({ parseTagValue: true }).parse(
      fs.readFileSync(settingsPath, "utf8"),
    ) as Record<string, unknown>;
    const internet = findRecordWithKey(parsed, "oscPort");
    const inputPort = validPort(internet?.oscPort);
    const responsePort = validPort(internet?.oscPortBack);
    return inputPort && responsePort && inputPort !== responsePort
      ? { inputPort, responsePort }
      : null;
  } catch {
    return null;
  }
}

function deckTrack(
  deck: MutableDeck,
  source: "current" | "loaded-deck",
): TrackTimelineItem {
  return withDjTrackIdentity({
    id: `virtualdj:${hash(`${deck.artist}:${deck.title}`)}`,
    artists: deck.artist ? [deck.artist] : [],
    bpm: deck.bpm,
    confidence: deck.isOnAir ? 0.98 : source === "current" ? 0.9 : 0.86,
    deck: deck.deck,
    fader: deck.fader,
    isOnAir: deck.isOnAir,
    isPlaying: deck.isPlaying,
    providerId: "virtualdj",
    source,
    sourceText:
      source === "loaded-deck"
        ? "VirtualDJ OSC loaded deck"
        : deck.isOnAir
          ? "VirtualDJ OSC on-air"
          : "VirtualDJ OSC fader confirmed",
    title: deck.title,
  });
}

function emptyDeck(deck: number): MutableDeck {
  return {
    artist: "",
    deck,
    fader: 0,
    isOnAir: false,
    isPlaying: false,
    loaded: false,
    title: "",
  };
}

function findRecordWithKey(
  value: unknown,
  key: string,
): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.hasOwn(record, key)) return record;
  for (const child of Object.values(record)) {
    const found = findRecordWithKey(child, key);
    if (found) return found;
  }
  return null;
}

function validPort(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number < 65_536
    ? number
    : null;
}

function rangedNumber(
  value: unknown,
  minimum: number,
  maximum: number,
): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum && number <= maximum
    ? number
    : undefined;
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true" || value === "on") {
    return true;
  }
  if (value === 0 || value === "0" || value === "false" || value === "off") {
    return false;
  }
  return undefined;
}

function clean(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).replace(/\s+/g, " ").trim().slice(0, 300)
    : "";
}

function hash(value: string): string {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 16);
}

function publicError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
