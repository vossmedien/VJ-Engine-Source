import { execFile } from "node:child_process";
import crypto from "node:crypto";
import type {
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

const SPOTIFY_JXA = String.raw`
(() => {
  const spotify = Application("Spotify");
  if (!spotify.running()) {
    return JSON.stringify({ running: false, state: "stopped" });
  }

  const state = String(spotify.playerState());
  if (state === "stopped") {
    return JSON.stringify({ running: true, state });
  }

  const track = spotify.currentTrack();
  return JSON.stringify({
    album: String(track.album() || ""),
    artist: String(track.artist() || ""),
    duration: Number(track.duration()),
    name: String(track.name() || ""),
    position: Number(spotify.playerPosition()),
    running: true,
    state,
  });
})()
`;

type SpotifyDesktopPayload = {
  album?: unknown;
  artist?: unknown;
  duration?: unknown;
  name?: unknown;
  position?: unknown;
  running?: unknown;
  state?: unknown;
};

type ScriptRunner = () => Promise<string>;

export class SpotifyDesktopSource implements PlaybackTrackSource {
  readonly id = "spotify-desktop";
  private cached:
    { checkedAtMs: number; status: PlaybackTrackSourceStatus } | undefined;
  private inFlight: Promise<PlaybackTrackSourceStatus> | null = null;

  constructor(
    private readonly options: {
      cacheMs?: number;
      now?: () => number;
      platform?: NodeJS.Platform;
      runScript?: ScriptRunner;
    } = {},
  ) {}

  status(): Promise<PlaybackTrackSourceStatus> {
    const now = (this.options.now ?? Date.now)();
    const cacheMs = this.options.cacheMs ?? 1_500;

    if (this.cached && now - this.cached.checkedAtMs < cacheMs) {
      return Promise.resolve(this.cached.status);
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    this.inFlight = this.readStatus()
      .then((status) => {
        this.cached = { checkedAtMs: now, status };
        return status;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  private async readStatus(): Promise<PlaybackTrackSourceStatus> {
    if ((this.options.platform ?? process.platform) !== "darwin") {
      return emptyStatus({ available: false });
    }

    try {
      const output = await (this.options.runScript ?? runSpotifyJxa)();
      const payload = JSON.parse(output) as SpotifyDesktopPayload;
      const running = payload.running === true;
      const currentTrack = running ? trackFromPayload(payload) : null;

      return {
        ...emptyStatus({ available: true }),
        connected: Boolean(currentTrack),
        confidence: currentTrack ? 0.96 : 0,
        currentTrack,
        health: currentTrack ? "ready" : running ? "idle" : "offline",
        running,
        updatedAt: new Date().toISOString(),
      };
    } catch {
      return {
        ...emptyStatus({ available: true }),
        error: "spotify_desktop_unavailable",
        updatedAt: new Date().toISOString(),
      };
    }
  }
}

function runSpotifyJxa(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", SPOTIFY_JXA],
      { maxBuffer: 64 * 1024, timeout: 2_500 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(stdout.trim());
      },
    );
  });
}

function trackFromPayload(
  payload: SpotifyDesktopPayload,
): TrackTimelineItem | null {
  const title = text(payload.name);

  if (!title) {
    return null;
  }

  const artist = text(payload.artist);
  const album = text(payload.album);
  const durationMs = positiveNumber(payload.duration);
  const progressSeconds = positiveNumber(payload.position);
  const identity = [title, artist, album, durationMs].filter(Boolean).join("|");
  const id = crypto
    .createHash("sha256")
    .update(identity)
    .digest("hex")
    .slice(0, 24);

  return {
    id: `spotify-desktop:${id}`,
    providerId: "spotify",
    source: "current",
    title,
    artists: artist ? [artist] : [],
    ...(album ? { album } : {}),
    ...(durationMs ? { durationMs: Math.round(durationMs) } : {}),
    ...(progressSeconds !== undefined
      ? { progressMs: Math.round(progressSeconds * 1_000) }
      : {}),
    isPlaying: payload.state === "playing",
    sourceText: "Spotify Desktop",
  };
}

function emptyStatus({
  available,
}: {
  available: boolean;
}): PlaybackTrackSourceStatus {
  return {
    id: "spotify-desktop",
    name: "Spotify Desktop",
    kind: "desktop-player",
    available,
    connected: false,
    running: false,
    capabilities: {
      currentTrack: true,
      upcomingTracks: false,
    },
    confidence: 0,
    currentTrack: null,
    health: available ? "idle" : "offline",
    loadedTracks: [],
    setupHint:
      "Spotify liefert nur den aktuellen Track, keine verlässliche DJ-Planung.",
    upcomingTracks: [],
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function positiveNumber(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}
