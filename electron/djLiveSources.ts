import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TraktorConnect } from "traktor-connect";
import {
  detectVirtualDjInstallation,
  VirtualDjConnect,
  VirtualDjNetworkControl,
  type VirtualDjTrackPayload,
} from "virtualdj-connect";
import { withDjTrackIdentity } from "./djTrackIdentity";
import { parseM3uPlan, parseTraktorNml } from "./djTrackPlanParsers";
import { OscDjSource } from "./oscDjSource";
import { DjaySource } from "./djaySource";
import { createCachedProcessNameProbe } from "./processNameProbe";
import {
  readVirtualDjOscConfig,
  VirtualDjOscClient,
} from "./virtualDjOscClient";
import type {
  DjSourceId,
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

export { OscDjSource } from "./oscDjSource";

export function createDjLiveSources(): PlaybackTrackSource[] {
  return [
    new TraktorDjSource(),
    new VirtualDjSource(),
    new DjaySource(),
    new OscDjSource({
      applicationPaths: [
        "/Applications/Ableton Live 12 Suite.app",
        "/Applications/Ableton Live 12 Standard.app",
      ],
      id: "ableton-live",
      name: "Ableton Live",
      port: envPort("VJ_ENGINE_ABLETON_OSC_PORT", 9871),
      setupHint:
        "VJ Track Bridge in Max for Live laden und OSC an Port 9871 senden.",
    }),
    new OscDjSource({
      applicationPaths: [],
      id: "alphatheta-link",
      name: "AlphaTheta / PRO DJ LINK",
      port: envPort("VJ_ENGINE_ALPHATHETA_OSC_PORT", 9872),
      setupHint:
        "PRO-DJ-LINK-Bridge im selben Netzwerk starten; VJ Engine liest nur Metadaten.",
    }),
    new OscDjSource({
      applicationPaths: ["/Applications/Engine DJ.app"],
      id: "stagelinq",
      name: "Engine Hardware / StageLinq",
      port: envPort("VJ_ENGINE_STAGELINQ_OSC_PORT", 9873),
      setupHint:
        "StageLinq-Bridge im Player-Netzwerk starten und OSC an Port 9873 senden.",
    }),
    new OscDjSource({
      applicationPaths: [],
      id: "generic-osc",
      name: "Generic OSC",
      port: envPort("VJ_ENGINE_GENERIC_OSC_PORT", 9874),
      setupHint:
        "OSC: /vj/deck/N title artist bpm durationMs progressMs playing fader isOnAir; /vj/plan title artist bpm.",
    }),
  ];
}

export class TraktorDjSource implements PlaybackTrackSource {
  readonly id = "traktor";
  private active = false;
  private connected = false;
  private connector: TraktorConnect | null = null;
  private currentTrack: TrackTimelineItem | null = null;
  private error = "";
  private planCache: {
    key: string;
    path?: string;
    tracks: TrackTimelineItem[];
  } = {
    key: "",
    tracks: [],
  };
  private updatedAt = "";

  async setActive(active: boolean): Promise<void> {
    if (!active) {
      this.active = false;
      await this.connector?.stop().catch(() => undefined);
      this.connector = null;
      this.connected = false;
      this.currentTrack = null;
      this.error = "";
      return;
    }
    if (this.active && this.connector) return;
    this.active = true;
    const connector = new TraktorConnect({
      port: envPort("VJ_ENGINE_TRAKTOR_BROADCAST_PORT", 8000),
      skipFirstTrack: false,
    });
    connector.on("connected", () => {
      this.connected = true;
      this.error = "";
    });
    connector.on("disconnected", () => {
      this.connected = false;
    });
    connector.on("track", (payload: { artist?: string; title?: string }) => {
      const title = clean(payload.title);
      const artist = clean(payload.artist);
      if (!title) return;
      this.currentTrack = liveTrack("traktor", title, artist, {
        confidence: 0.9,
        isOnAir: true,
        sourceText: "Traktor Ogg metadata broadcast",
      });
      this.updatedAt = new Date().toISOString();
    });
    connector.on("error", (cause: Error) => {
      this.error = publicError(cause, "traktor_broadcast_error");
    });
    this.connector = connector;
    try {
      await connector.start();
      this.error = "";
    } catch (cause) {
      this.error = publicError(cause, "traktor_broadcast_unavailable");
      await connector.stop().catch(() => undefined);
      this.connector = null;
    }
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const collectionPath = findNewestTraktorCollection();
    const plan = collectionPath ? this.readPlan(collectionPath) : [];
    const appAvailable = [
      "/Applications/Traktor Pro 4.app",
      "/Applications/Traktor Pro 3.app",
    ].some(fs.existsSync);
    const available = appAvailable || Boolean(collectionPath) || this.active;
    return {
      id: this.id,
      name: "Traktor Pro",
      kind: "dj-software",
      available,
      connected: this.connected,
      running: this.connected,
      capabilities: {
        currentTrack: true,
        loadedDecks: false,
        upcomingTracks: true,
      },
      confidence:
        this.connected && this.currentTrack ? 0.9 : plan.length ? 0.72 : 0,
      currentTrack: this.connected ? this.currentTrack : null,
      dataPath: collectionPath,
      error: this.error || undefined,
      health: this.error
        ? "error"
        : this.connected
          ? "ready"
          : available
            ? "needs-setup"
            : "offline",
      loadedTracks: [],
      setupHint:
        "Broadcasting in Traktor auf 127.0.0.1:8000 aktivieren; Collection-NML liefert den Plan.",
      upcomingTracks: plan,
      updatedAt: this.updatedAt || safeMtime(collectionPath)?.toISOString(),
    };
  }

  private readPlan(collectionPath: string): TrackTimelineItem[] {
    const stat = safeStat(collectionPath);
    const key = stat ? `${stat.size}:${stat.mtimeMs}` : collectionPath;
    if (this.planCache.key === key) return this.planCache.tracks;
    try {
      const tracks = parseTraktorNml(fs.readFileSync(collectionPath, "utf8"));
      this.planCache = { key, path: collectionPath, tracks };
      return tracks;
    } catch (cause) {
      this.error = publicError(cause, "traktor_collection_unreadable");
      this.planCache = { key, path: collectionPath, tracks: [] };
      return [];
    }
  }
}

export class VirtualDjSource implements PlaybackTrackSource {
  readonly id = "virtualdj";
  private active = false;
  private connected = false;
  private currentTrack: TrackTimelineItem | null = null;
  private error = "";
  private history: VirtualDjConnect | null = null;
  private lastDeckRefreshAt = 0;
  private loadedDecks = new Map<number, TrackTimelineItem>();
  private network: VirtualDjNetworkControl | null = null;
  private osc: VirtualDjOscClient | null = null;
  private planCache: {
    key: string;
    path?: string;
    tracks: TrackTimelineItem[];
  } = { key: "", tracks: [] };
  private updatedAt = "";

  constructor(
    private readonly options: {
      basePath?: string;
      historyPollIntervalMs?: number;
      isAppRunning?: () => boolean | Promise<boolean>;
    } = {},
  ) {}

  async setActive(active: boolean): Promise<void> {
    if (!active) {
      this.active = false;
      this.history?.stop();
      this.network?.stop();
      this.history = null;
      this.lastDeckRefreshAt = 0;
      this.loadedDecks.clear();
      this.network = null;
      this.osc?.stop();
      this.osc = null;
      this.connected = false;
      this.currentTrack = null;
      this.error = "";
      return;
    }
    this.active = true;
    let acceptHistoryUpdates = false;
    const onTrack = async (payload: VirtualDjTrackPayload) => {
      const fromHistory = !payload.deck;
      if (fromHistory) {
        if (!acceptHistoryUpdates) return;
        if (!(await this.appProcessRunning())) return;
      }
      const title = clean(payload.title);
      if (!title) return;
      this.currentTrack = liveTrack("virtualdj", title, clean(payload.artist), {
        album: clean(payload.album) || undefined,
        bpm: finite(payload.bpm),
        confidence: payload.deck ? 0.95 : 0.68,
        deck: payload.deck,
        durationMs: finite(payload.duration)
          ? Math.round(payload.duration! * 1_000)
          : undefined,
        genre: clean(payload.genre) || undefined,
        isOnAir: payload.isOnAir,
        sourceText: payload.deck
          ? "VirtualDJ Network Control"
          : "VirtualDJ history",
        uri: payload.fileLocation,
      });
      this.updatedAt = new Date().toISOString();
    };
    if (!this.history) {
      const history = new VirtualDjConnect({
        basePath: this.options.basePath,
        pollIntervalMs: this.options.historyPollIntervalMs ?? 3_000,
      });
      history.on("track", (payload) => void onTrack(payload));
      history.on("ready", () => {
        if (!this.connected) this.error = "";
      });
      history.on("error", (cause: Error) => {
        if (!this.connected)
          this.error = publicError(cause, "virtualdj_history_error");
      });
      history.start();
      // virtualdj-connect emits the pre-existing last History row synchronously.
      // Accept only later changes so a previous session cannot become current.
      acceptHistoryUpdates = true;
      this.history = history;
    }

    const installation = detectVirtualDjInstallation(this.options.basePath);
    const oscConfig = readVirtualDjOscConfig(installation.path);
    if (
      oscConfig &&
      (!this.osc ||
        this.osc.config.inputPort !== oscConfig.inputPort ||
        this.osc.config.responsePort !== oscConfig.responsePort)
    ) {
      this.osc?.stop();
      this.osc = new VirtualDjOscClient(oscConfig);
      await this.osc.start();
    } else if (!oscConfig && this.osc) {
      this.osc.stop();
      this.osc = null;
    }
    const oscSnapshot = this.osc?.snapshot();
    if (oscSnapshot?.connected) {
      this.network?.stop();
      this.network = null;
      this.connected = false;
      this.error = "";
      return;
    }
    if (this.osc && !this.osc.shouldUseFallback()) return;

    if (this.network?.running) return;
    this.network?.stop();

    const network = new VirtualDjNetworkControl({
      pollIntervalMs: 1_000,
      port: envPort("VJ_ENGINE_VIRTUALDJ_NETWORK_PORT", 8080),
    });
    network.on("track", (payload) => void onTrack(payload));
    network.on("ready", () => {
      this.connected = true;
      this.error = "";
    });
    network.on("onair", (onAir: boolean, deck: number) => {
      if (this.currentTrack && this.currentTrack.deck === deck) {
        this.currentTrack = { ...this.currentTrack, isOnAir: onAir };
      }
    });
    network.on("error", (cause: Error) => {
      this.connected = false;
      this.error = publicError(cause, "virtualdj_network_control_unavailable");
    });
    this.network = network;
    await network.start();
    if (!network.running && !this.error) {
      this.error = "virtualdj_network_control_unavailable";
    }
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const installation = detectVirtualDjInstallation(this.options.basePath);
    const plan = this.readPlan(installation.path);
    const osc = this.osc?.snapshot();
    const appProcessRunning = await this.appProcessRunning();
    if (
      !appProcessRunning &&
      this.currentTrack?.sourceText === "VirtualDJ history"
    ) {
      this.currentTrack = null;
    }
    if (this.network?.running && Date.now() - this.lastDeckRefreshAt >= 2_500) {
      await this.refreshLoadedDecks(this.network);
    }
    const fallbackTrack = this.currentTrack;
    const currentTrack =
      this.active && (osc?.currentTrack || fallbackTrack)
        ? {
            ...(osc?.currentTrack ?? fallbackTrack!),
            isOnAir:
              osc?.currentTrack?.isOnAir ??
              this.network?.onAir ??
              fallbackTrack?.isOnAir,
          }
        : null;
    const connected = Boolean(osc?.connected || this.connected || currentTrack);
    return {
      id: this.id,
      name: "VirtualDJ",
      kind: "dj-software",
      available: installation.found || this.active,
      connected,
      running: Boolean(
        osc?.running || this.network?.running || appProcessRunning,
      ),
      capabilities: {
        currentTrack: true,
        loadedDecks: true,
        upcomingTracks: true,
      },
      confidence: currentTrack?.confidence ?? (plan.tracks.length ? 0.72 : 0),
      clock:
        osc?.clock ??
        (currentTrack?.bpm && this.updatedAt
          ? {
              bpm: currentTrack.bpm,
              confidence: this.connected ? 0.82 : 0.62,
              running: currentTrack.isPlaying ?? currentTrack.isOnAir,
              source: "VirtualDJ Network Control",
              updatedAt: this.updatedAt,
            }
          : undefined),
      currentTrack,
      dataPath:
        plan.path ?? (installation.found ? installation.path : undefined),
      error: osc?.error || this.error || undefined,
      health: connected
        ? "ready"
        : installation.found
          ? "needs-setup"
          : "offline",
      loadedTracks: osc?.connected
        ? osc.loadedTracks
        : [...this.loadedDecks.values()].sort(
            (left, right) => (left.deck ?? 0) - (right.deck ?? 0),
          ),
      setupHint:
        "VirtualDJ OSC aktivieren; Network Control und History sind automatische Fallbacks.",
      upcomingTracks: plan.tracks,
      updatedAt:
        osc?.updatedAt ||
        this.updatedAt ||
        safeMtime(plan.path)?.toISOString() ||
        undefined,
    };
  }

  private readPlan(basePath: string): {
    path?: string;
    tracks: TrackTimelineItem[];
  } {
    const playlistPath = newestVirtualDjPlaylist(basePath);
    const stat = safeStat(playlistPath);
    const key = stat
      ? `${playlistPath}:${stat.size}:${stat.mtimeMs}`
      : (playlistPath ?? "");
    if (this.planCache.key === key) return this.planCache;
    if (!playlistPath || !stat || stat.size > 24 * 1024 * 1024) {
      this.planCache = { key, tracks: [] };
      return this.planCache;
    }
    try {
      this.planCache = {
        key,
        path: playlistPath,
        tracks: parseM3uPlan(fs.readFileSync(playlistPath, "utf8"), this.id),
      };
    } catch {
      this.planCache = { key, path: playlistPath, tracks: [] };
    }
    return this.planCache;
  }

  private async appProcessRunning(): Promise<boolean> {
    return Boolean(
      await Promise.resolve(
        (this.options.isAppRunning ?? virtualDjProcessRunning)(),
      ),
    );
  }

  private async refreshLoadedDecks(
    network: VirtualDjNetworkControl,
  ): Promise<void> {
    this.lastDeckRefreshAt = Date.now();
    const snapshots = await Promise.all(
      [1, 2, 3, 4].map((deck) => readVirtualDjDeck(network, deck)),
    );
    this.loadedDecks.clear();
    for (const snapshot of snapshots) {
      if (!snapshot) continue;
      const track = liveTrack("virtualdj", snapshot.title, snapshot.artist, {
        bpm: snapshot.bpm,
        confidence: snapshot.isOnAir ? 0.95 : 0.86,
        deck: snapshot.deck,
        isOnAir: snapshot.isOnAir,
        source: "loaded-deck",
        sourceText: "VirtualDJ loaded deck",
      });
      this.loadedDecks.set(snapshot.deck, track);
    }
  }
}

function newestVirtualDjPlaylist(basePath: string): string | undefined {
  const playlistRoot = path.join(basePath, "Playlists");
  const candidates = ["**/*.m3u", "**/*.m3u8"].flatMap((pattern) => {
    try {
      return fs.globSync(path.join(playlistRoot, pattern));
    } catch {
      return [];
    }
  });
  return candidates
    .map((candidate) => ({
      candidate,
      modifiedAt: safeMtime(candidate)?.getTime() ?? 0,
    }))
    .sort((left, right) => right.modifiedAt - left.modifiedAt)[0]?.candidate;
}

function liveTrack(
  providerId: DjSourceId,
  title: string,
  artist: string,
  patch: Partial<TrackTimelineItem> = {},
): TrackTimelineItem {
  return withDjTrackIdentity({
    id: `${providerId}:${hash(`${artist}:${title}`)}`,
    artists: artist ? [artist] : [],
    providerId,
    source: "current",
    title,
    ...patch,
  });
}

async function readVirtualDjDeck(
  network: VirtualDjNetworkControl,
  deck: number,
): Promise<{
  artist: string;
  bpm?: number;
  deck: number;
  isOnAir: boolean;
  title: string;
} | null> {
  const prefix = `deck ${deck} `;
  try {
    const loaded = await network.query(`${prefix}loaded`);
    if (!/^(true|yes|on|1)$/iu.test(clean(loaded))) return null;
    const [titleRaw, artistRaw, bpmRaw] = await Promise.all([
      network.query(`${prefix}get_loaded_song 'title'`),
      network.query(`${prefix}get_loaded_song 'artist'`),
      network.query(`${prefix}get_bpm absolute`).catch(() => ""),
    ]);
    const title = clean(titleRaw).replace(/^['"]|['"]$/gu, "");
    if (!title || /^error:-?\d+$/iu.test(title)) return null;
    const artist = clean(artistRaw).replace(/^['"]|['"]$/gu, "");
    return {
      artist: /^error:-?\d+$/iu.test(artist) ? "" : artist,
      bpm: finite(clean(bpmRaw).replace(/^['"]|['"]$/gu, "")),
      deck,
      isOnAir: network.onAir && network.onAirDeck === deck,
      title,
    };
  } catch {
    return null;
  }
}

function findNewestTraktorCollection(): string | undefined {
  const root = path.join(os.homedir(), "Documents", "Native Instruments");
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^Traktor /iu.test(entry.name))
      .map((entry) => path.join(root, entry.name, "collection.nml"))
      .filter(fs.existsSync)
      .map((candidate) => ({
        candidate,
        mtime: safeMtime(candidate)?.getTime() ?? 0,
      }))
      .sort((left, right) => right.mtime - left.mtime)[0]?.candidate;
  } catch {
    return undefined;
  }
}

function safeStat(value: string | undefined): fs.Stats | null {
  if (!value) return null;
  try {
    return fs.statSync(value);
  } catch {
    return null;
  }
}

function safeMtime(value: string | undefined): Date | null {
  return safeStat(value)?.mtime ?? null;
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

function envPort(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 && value < 65_536
    ? value
    : fallback;
}

function publicError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

const virtualDjProcessRunning = createCachedProcessNameProbe("VirtualDJ", {
  cacheMs: 2_500,
  timeoutMs: 300,
});
