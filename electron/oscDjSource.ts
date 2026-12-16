import crypto from "node:crypto";
import fs from "node:fs";
import { Server as OscServer } from "node-osc";
import { withDjTrackIdentity } from "./djTrackIdentity";
import type {
  DjSourceId,
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

export type OscSourceConfig = {
  applicationPaths: string[];
  id: Extract<
    DjSourceId,
    "ableton-live" | "alphatheta-link" | "stagelinq" | "generic-osc"
  >;
  name: string;
  port: number;
  setupHint: string;
};

type OscDeckState = {
  audible: boolean;
  fader: number;
  onAir: boolean;
  track: TrackTimelineItem;
};

export class OscDjSource implements PlaybackTrackSource {
  readonly id: OscSourceConfig["id"];
  private active = false;
  private currentTrack: TrackTimelineItem | null = null;
  private clock: PlaybackTrackSourceStatus["clock"];
  private error = "";
  private lastMessageAt = 0;
  private loadedDecks = new Map<number, OscDeckState>();
  private pendingCurrent: { count: number; id: string } | null = null;
  private plan: TrackTimelineItem[] = [];
  private server: OscServer | null = null;

  constructor(private readonly config: OscSourceConfig) {
    this.id = config.id;
  }

  async setActive(active: boolean): Promise<void> {
    if (!active) {
      this.active = false;
      this.server?.close();
      this.server = null;
      this.currentTrack = null;
      this.clock = undefined;
      this.lastMessageAt = 0;
      this.loadedDecks.clear();
      this.pendingCurrent = null;
      this.error = "";
      return;
    }
    if (this.active && this.server) return;
    this.active = true;
    try {
      const server = new OscServer(this.config.port, "127.0.0.1");
      server.on("message", (message: unknown[]) => this.handleMessage(message));
      server.on("error", (cause: Error) => {
        this.error = publicError(cause, "osc_source_error");
      });
      this.server = server;
      this.error = "";
    } catch (cause) {
      this.error = publicError(cause, "osc_source_unavailable");
    }
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const connected = Date.now() - this.lastMessageAt < 15_000;
    const available =
      this.config.applicationPaths.some(fs.existsSync) || this.active;
    return {
      id: this.id,
      name: this.config.name,
      kind: "network-player",
      available,
      connected,
      running: connected,
      capabilities: {
        beatClock: true,
        currentTrack: true,
        loadedDecks: true,
        upcomingTracks: true,
      },
      confidence: connected ? 0.92 : 0,
      clock: connected ? this.clock : undefined,
      currentTrack: connected ? this.currentTrack : null,
      error: this.error || undefined,
      health: this.error
        ? "error"
        : connected
          ? "ready"
          : available
            ? "idle"
            : "offline",
      loadedTracks: connected
        ? [...this.loadedDecks.values()]
            .map(({ track }) => track)
            .sort((left, right) => (left.deck ?? 0) - (right.deck ?? 0))
        : [],
      setupHint: `${this.config.setupHint} (OSC ${this.config.port})`,
      upcomingTracks: this.plan,
      updatedAt: this.lastMessageAt
        ? new Date(this.lastMessageAt).toISOString()
        : undefined,
    };
  }

  private handleMessage(message: unknown[]): void {
    const [address, ...args] = message;
    if (typeof address !== "string") return;
    if (address === "/vj/clear") {
      this.currentTrack = null;
      this.clock = undefined;
      this.plan = [];
      this.loadedDecks.clear();
      this.pendingCurrent = null;
    } else if (address === "/vj/plan/reset") {
      this.plan = [];
    } else if (address === "/vj/current") {
      this.currentTrack = oscTrack(this.id, args, "current");
      this.pendingCurrent = null;
      if (this.currentTrack?.bpm) {
        this.clock = clockSnapshot(
          this.currentTrack.bpm,
          undefined,
          this.currentTrack.isPlaying,
          "OSC current track",
        );
      }
    } else if (address === "/vj/clock") {
      const bpm = finite(args[0]);
      if (!bpm || bpm < 30 || bpm > 300) return;
      this.clock = clockSnapshot(
        bpm,
        normalizedPhase(args[1]),
        booleanValue(args[2]),
        "OSC beat clock",
      );
    } else if (address === "/vj/plan") {
      const track = oscTrack(this.id, args, "plan");
      if (track) {
        this.plan = [
          ...this.plan.filter((item) => item.id !== track.id),
          track,
        ].slice(-50);
      }
    } else if (/^\/vj\/deck\/\d+$/u.test(address)) {
      const deck = Number(address.split("/").pop());
      const state = oscDeck(this.id, args, deck);
      if (state) {
        this.loadedDecks.set(deck, state);
      } else {
        this.loadedDecks.delete(deck);
      }
      this.selectAudibleDeck();
    } else {
      return;
    }
    this.lastMessageAt = Date.now();
    this.error = "";
  }

  private selectAudibleDeck(): void {
    const candidate = [...this.loadedDecks.values()]
      .filter(({ audible }) => audible)
      .sort(
        (left, right) =>
          Number(right.onAir) - Number(left.onAir) || right.fader - left.fader,
      )[0];
    if (!candidate) return;
    const current = {
      ...candidate.track,
      confidence: candidate.onAir ? 0.95 : 0.9,
      isOnAir: candidate.onAir,
      source: "current" as const,
      sourceText: candidate.onAir
        ? "OSC deck on-air"
        : "OSC deck fader confirmed",
    };
    this.confirmCurrent(current, candidate.onAir);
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
}

function oscDeck(
  providerId: OscSourceConfig["id"],
  args: unknown[],
  deck: number,
): OscDeckState | null {
  const track = oscTrack(providerId, args, "loaded-deck", deck);
  if (!track) return null;
  const fader = clamp01(finite(args[6]) ?? 0);
  const onAir = booleanValue(args[7]) === true;
  const playing = track.isPlaying === true;
  track.fader = fader;
  track.isOnAir = onAir;
  return {
    audible: onAir || (playing && fader >= 0.15),
    fader,
    onAir,
    track,
  };
}

function oscTrack(
  providerId: OscSourceConfig["id"],
  args: unknown[],
  source: "current" | "loaded-deck" | "plan",
  deck?: number,
): TrackTimelineItem | null {
  const title = clean(args[0]);
  if (!title) return null;
  const artist = clean(args[1]);
  const bpm = finite(args[2]);
  const durationMs = finite(args[3]);
  const progressMs = finite(args[4]);
  const playing = booleanValue(args[5]);
  return withDjTrackIdentity({
    id: `${providerId}:${hash(`${artist}:${title}`)}`,
    artists: artist ? [artist] : [],
    bpm,
    confidence: 0.92,
    deck,
    durationMs,
    isOnAir: source === "current" ? playing : undefined,
    isPlaying: playing,
    progressMs,
    providerId,
    source,
    sourceText: "OSC metadata bridge",
    title,
  });
}

function clockSnapshot(
  bpm: number,
  phase: number | undefined,
  running: boolean | undefined,
  source: string,
): NonNullable<PlaybackTrackSourceStatus["clock"]> {
  return {
    bpm,
    confidence: phase === undefined ? 0.76 : 0.94,
    phase,
    running,
    source,
    updatedAt: new Date().toISOString(),
  };
}

function normalizedPhase(value: unknown): number | undefined {
  const phase = finite(value);
  return phase === undefined ? undefined : Math.min(1, Math.max(0, phase));
}

function hash(value: string): string {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 16);
}

function clean(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).replace(/\s+/g, " ").trim()
    : "";
}

function finite(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return undefined;
}

function publicError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
