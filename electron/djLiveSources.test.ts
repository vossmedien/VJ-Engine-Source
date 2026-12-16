import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client as OscClient } from "node-osc";
import { afterEach, describe, expect, it } from "vitest";
import { OscDjSource, TraktorDjSource, VirtualDjSource } from "./djLiveSources";

const originalEnvironment = { ...process.env };
const temporaryRoots: string[] = [];

afterEach(() => {
  process.env = { ...originalEnvironment };
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("DJ live sources", () => {
  it("keeps OSC current, loaded decks, and plan tracks in separate horizons", async () => {
    const port = await reserveTcpPort();
    const source = new OscDjSource({
      applicationPaths: [],
      id: "generic-osc",
      name: "Generic OSC",
      port,
      setupHint: "test",
    });
    const client = new OscClient("127.0.0.1", port);

    try {
      await source.setActive(true);
      await delay(40);
      await sendOsc(client, "/vj/deck/2", "Loaded", "DJ", 126, 180_000, 0, 0);
      await sendOsc(
        client,
        "/vj/current",
        "On Air",
        "DJ",
        128,
        200_000,
        4_000,
        1,
      );
      await sendOsc(client, "/vj/plan", "Next", "Guest", 130, 210_000);
      await sendOsc(client, "/vj/clock", 128.4, 0.25, 1);

      const status = await eventually(
        () => source.status(),
        (snapshot) =>
          snapshot.currentTrack?.title === "On Air" &&
          snapshot.loadedTracks?.[0]?.title === "Loaded" &&
          snapshot.upcomingTracks[0]?.title === "Next" &&
          snapshot.clock?.phase === 0.25,
      );

      expect(status.currentTrack).toMatchObject({
        source: "current",
        title: "On Air",
      });
      expect(status.loadedTracks).toEqual([
        expect.objectContaining({
          deck: 2,
          source: "loaded-deck",
          title: "Loaded",
        }),
      ]);
      expect(status.upcomingTracks).toEqual([
        expect.objectContaining({ source: "plan", title: "Next" }),
      ]);
      expect(status.clock).toMatchObject({
        confidence: 0.94,
        phase: 0.25,
        running: true,
        source: "OSC beat clock",
      });
      expect(status.clock?.bpm).toBeCloseTo(128.4, 3);

      await sendOsc(client, "/vj/plan/reset");
      const reset = await eventually(
        () => source.status(),
        (snapshot) => snapshot.upcomingTracks.length === 0,
      );
      expect(reset.currentTrack?.title).toBe("On Air");
    } finally {
      client.close();
      await source.setActive(false);
    }

    expect((await source.status()).connected).toBe(false);
  });

  it("uses OSC on-air and confirmed fader state without promoting cueing", async () => {
    const port = await reserveTcpPort();
    const source = new OscDjSource({
      applicationPaths: [],
      id: "generic-osc",
      name: "Generic OSC",
      port,
      setupHint: "test",
    });
    const client = new OscClient("127.0.0.1", port);

    try {
      await source.setActive(true);
      await delay(40);
      await sendOsc(
        client,
        "/vj/deck/1",
        "Track A",
        "DJ",
        126,
        180_000,
        0,
        1,
        1,
        1,
      );
      await sendOsc(
        client,
        "/vj/deck/2",
        "Cue Track",
        "DJ",
        128,
        180_000,
        0,
        1,
        0,
        0,
      );

      const cueing = await eventually(
        () => source.status(),
        (snapshot) => snapshot.loadedTracks?.length === 2,
      );
      expect(cueing.currentTrack).toMatchObject({
        deck: 1,
        source: "current",
        title: "Track A",
      });
      expect(cueing.loadedTracks?.[1]).toMatchObject({
        deck: 2,
        fader: 0,
        isOnAir: false,
        source: "loaded-deck",
        title: "Cue Track",
      });

      await sendOsc(
        client,
        "/vj/deck/1",
        "Track A",
        "DJ",
        126,
        180_000,
        0,
        1,
        0.05,
        0,
      );
      await sendOsc(
        client,
        "/vj/deck/2",
        "Cue Track",
        "DJ",
        128,
        180_000,
        0,
        1,
        0.85,
        0,
      );
      await delay(30);
      expect((await source.status()).currentTrack?.title).toBe("Track A");

      await sendOsc(
        client,
        "/vj/deck/2",
        "Cue Track",
        "DJ",
        128,
        180_000,
        0,
        1,
        0.85,
        0,
      );
      const confirmed = await eventually(
        () => source.status(),
        (snapshot) => snapshot.currentTrack?.title === "Cue Track",
      );
      expect(confirmed.currentTrack).toMatchObject({
        confidence: 0.9,
        deck: 2,
        isOnAir: false,
        sourceText: "OSC deck fader confirmed",
      });

      await sendOsc(client, "/vj/plan", "Later", "Guest", 130, 210_000);
      await sendOsc(
        client,
        "/vj/deck/1",
        "Track A",
        "DJ",
        126,
        180_000,
        0,
        1,
        0.7,
        1,
      );
      const onAir = await eventually(
        () => source.status(),
        (snapshot) => snapshot.currentTrack?.title === "Track A",
      );
      expect(onAir.currentTrack).toMatchObject({
        confidence: 0.95,
        deck: 1,
        isOnAir: true,
        sourceText: "OSC deck on-air",
      });

      await source.setActive(false);
      const disconnected = await source.status();
      expect(disconnected).toMatchObject({
        clock: undefined,
        connected: false,
        currentTrack: null,
        loadedTracks: [],
      });
      expect(disconnected.upcomingTracks).toEqual([
        expect.objectContaining({ title: "Later" }),
      ]);
    } finally {
      client.close();
      await source.setActive(false);
    }
  });

  it("retries Traktor after its broadcast port becomes available", async () => {
    const port = await reserveTcpPort();
    process.env.VJ_ENGINE_TRAKTOR_BROADCAST_PORT = String(port);
    const occupyingSource = new TraktorDjSource();
    const source = new TraktorDjSource();

    await occupyingSource.setActive(true);
    await source.setActive(true);
    expect((await source.status()).error).toBeTruthy();
    await occupyingSource.setActive(false);

    await source.setActive(true);
    const client = net.createConnection({ host: "127.0.0.1", port });
    try {
      await new Promise<void>((resolve, reject) => {
        client.once("connect", resolve);
        client.once("error", reject);
      });
      const status = await eventually(
        () => source.status(),
        (snapshot) => snapshot.connected,
      );
      expect(status.health).toBe("ready");
    } finally {
      client.destroy();
      await source.setActive(false);
    }
  });

  it("retries VirtualDJ Network Control after a late plugin start", async () => {
    const port = await reserveTcpPort();
    process.env.VJ_ENGINE_VIRTUALDJ_NETWORK_PORT = String(port);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-virtualdj-live-"));
    temporaryRoots.push(root);
    const source = new VirtualDjSource({ basePath: root });

    await source.setActive(true);
    expect((await source.status()).connected).toBe(false);

    const server = http.createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("123");
    });
    await listen(server, port);
    try {
      await source.setActive(true);
      expect((await source.status()).connected).toBe(true);
    } finally {
      await source.setActive(false);
      await closeServer(server);
    }
  });

  it("loads a saved VirtualDJ playlist as plan, never History as future", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-virtualdj-plan-"));
    temporaryRoots.push(root);
    const playlists = path.join(root, "Playlists");
    const history = path.join(root, "History");
    fs.mkdirSync(playlists, { recursive: true });
    fs.mkdirSync(history, { recursive: true });
    fs.writeFileSync(
      path.join(history, "played.m3u"),
      "#EXTM3U\n#EXTINF:180,Past Artist - Past Track\n/music/past.mp3\n",
    );
    fs.writeFileSync(
      path.join(playlists, "tonight.m3u8"),
      [
        "#EXTM3U",
        "#EXTINF:240,First Artist - First Planned",
        "/music/first.mp3",
        "#EXTINF:210,Second Artist - Second Planned",
        "/music/second.mp3",
      ].join("\n"),
    );

    const status = await new VirtualDjSource({ basePath: root }).status();

    expect(status.capabilities.upcomingTracks).toBe(true);
    expect(status.upcomingTracks.map(({ title }) => title)).toEqual([
      "First Planned",
      "Second Planned",
    ]);
    expect(status.upcomingTracks).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: "Past Track" }),
      ]),
    );
    expect(status.dataPath).toBe(path.join(playlists, "tonight.m3u8"));
  });

  it("never republishes stale VirtualDJ history across app restarts", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-virtualdj-stale-"));
    temporaryRoots.push(root);
    const history = path.join(root, "History");
    fs.mkdirSync(history, { recursive: true });
    fs.writeFileSync(
      path.join(history, "2026-08-02.m3u"),
      [
        "#EXTVDJ:<time>11:22</time><artist>Old DJ</artist><title>Old Track</title>",
        "/music/old.mp3",
      ].join("\n"),
    );
    let appRunning = false;
    const source = new VirtualDjSource({
      basePath: root,
      historyPollIntervalMs: 20,
      isAppRunning: () => appRunning,
    });

    try {
      await source.setActive(true);
      expect(await source.status()).toMatchObject({
        connected: false,
        currentTrack: null,
        running: false,
      });

      appRunning = true;
      expect(await source.status()).toMatchObject({
        connected: false,
        currentTrack: null,
        running: true,
      });

      fs.appendFileSync(
        path.join(history, "2026-08-02.m3u"),
        [
          "",
          "#EXTVDJ:<time>15:25</time><artist>Live DJ</artist><title>Fresh Track</title>",
          "/music/fresh.mp3",
        ].join("\n"),
      );
      const live = await eventually(
        () => source.status(),
        (snapshot) => snapshot.currentTrack?.title === "Fresh Track",
      );
      expect(live).toMatchObject({
        connected: true,
        currentTrack: {
          artists: ["Live DJ"],
          sourceText: "VirtualDJ history",
          title: "Fresh Track",
        },
        running: true,
      });

      appRunning = false;
      expect(await source.status()).toMatchObject({
        connected: false,
        currentTrack: null,
        running: false,
      });

      appRunning = true;
      expect(await source.status()).toMatchObject({
        connected: false,
        currentTrack: null,
        running: true,
      });
    } finally {
      await source.setActive(false);
    }
  });
});

function reserveTcpPort(): Promise<number> {
  const server = net.createServer();
  return listen(server).then(async () => {
    const port = (server.address() as net.AddressInfo).port;
    await closeServer(server);
    return port;
  });
}

function listen(server: net.Server | http.Server, port = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(server: net.Server | http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function sendOsc(
  client: OscClient,
  ...message: Array<string | number>
): Promise<void> {
  return new Promise((resolve, reject) => {
    client.send(message, (error?: Error) =>
      error ? reject(error) : resolve(),
    );
  });
}

async function eventually<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean | undefined,
): Promise<T> {
  const deadline = Date.now() + 2_000;
  let value = await read();
  while (!predicate(value) && Date.now() < deadline) {
    await delay(20);
    value = await read();
  }
  expect(predicate(value)).toBe(true);
  return value;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
