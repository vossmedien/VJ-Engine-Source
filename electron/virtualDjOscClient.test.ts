import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client as OscClient, Server as OscServer } from "node-osc";
import { afterEach, describe, expect, it } from "vitest";
import {
  readVirtualDjOscConfig,
  VirtualDjOscClient,
} from "./virtualDjOscClient";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("VirtualDJ OSC client", () => {
  it("reads enabled loopback ports from VirtualDJ settings", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-virtualdj-osc-"));
    roots.push(root);
    fs.writeFileSync(
      path.join(root, "settings.xml"),
      "<settings><internet><oscPort>9750</oscPort><oscPortBack>9751</oscPortBack></internet></settings>",
    );

    expect(readVirtualDjOscConfig(root)).toEqual({
      inputPort: 9750,
      responsePort: 9751,
    });
  });

  it("separates cueing, confirmed fader changes, and explicit on-air", () => {
    let now = 1_000;
    const client = new VirtualDjOscClient(
      { inputPort: 9750, responsePort: 9751 },
      () => now,
    );

    sendDeck(client, 1, "Track A", 126, 1, true, true);
    sendDeck(client, 2, "Cue Track", 128, 0, true, false);
    expect(client.snapshot().currentTrack).toMatchObject({
      deck: 1,
      source: "current",
      title: "Track A",
    });
    expect(client.snapshot().loadedTracks[1]).toMatchObject({
      deck: 2,
      fader: 0,
      isOnAir: false,
      source: "loaded-deck",
      title: "Cue Track",
    });

    send(client, 1, "is_audible", 0);
    send(client, 1, "get_volume", 0.05);
    send(client, 2, "get_volume", 0.85);
    expect(client.snapshot().currentTrack?.title).toBe("Track A");
    now += 120;
    send(client, 2, "get_volume", 0.85);
    expect(client.snapshot().currentTrack).toMatchObject({
      deck: 2,
      isOnAir: false,
      sourceText: "VirtualDJ OSC fader confirmed",
      title: "Cue Track",
    });

    send(client, 1, "get_volume", 0.4);
    send(client, 1, "is_audible", 1);
    expect(client.snapshot().currentTrack).toMatchObject({
      confidence: 0.98,
      deck: 1,
      isOnAir: true,
      sourceText: "VirtualDJ OSC on-air",
      title: "Track A",
    });

    now += 5_001;
    expect(client.snapshot()).toMatchObject({
      connected: false,
      currentTrack: null,
      loadedTracks: [],
    });
  });

  it("subscribes read-only and receives OSC deck metadata over loopback", async () => {
    const inputPort = await reservePort();
    const responsePort = await reservePort();
    const received: string[] = [];
    const virtualDj = new OscServer(inputPort, "127.0.0.1");
    virtualDj.on("message", ([address]: unknown[]) => {
      if (typeof address === "string") received.push(address);
    });
    const response = new OscClient("127.0.0.1", responsePort);
    const client = new VirtualDjOscClient({ inputPort, responsePort });

    try {
      await client.start();
      await eventually(() =>
        received.some(
          (address) => address === "/vdj/subscribe/deck/1/get_title",
        ),
      );
      expect(received).toContain("/vdj/query/deck/4/is_audible");
      expect(
        received.every((address) => /\/(query|subscribe)\//u.test(address)),
      ).toBe(true);

      await sendOsc(response, "/vdj/deck/1/get_title", "Loopback Track");
      await sendOsc(response, "/vdj/deck/1/get_artist", "Loopback DJ");
      await sendOsc(response, "/vdj/deck/1/loaded", 1);
      await sendOsc(response, "/vdj/deck/1/play", 1);
      await sendOsc(response, "/vdj/deck/1/get_volume", 0.8);
      await sendOsc(response, "/vdj/deck/1/is_audible", 1);

      await eventually(
        () => client.snapshot().currentTrack?.title === "Loopback Track",
      );
      expect(client.snapshot()).toMatchObject({
        connected: true,
        currentTrack: {
          artists: ["Loopback DJ"],
          deck: 1,
          title: "Loopback Track",
        },
      });
    } finally {
      client.stop();
      response.close();
      virtualDj.close();
    }
  });
});

function sendDeck(
  client: VirtualDjOscClient,
  deck: number,
  title: string,
  bpm: number,
  fader: number,
  playing: boolean,
  onAir: boolean,
): void {
  send(client, deck, "get_title", title);
  send(client, deck, "get_artist", "DJ Test");
  send(client, deck, "get_bpm", bpm);
  send(client, deck, "loaded", 1);
  send(client, deck, "play", Number(playing));
  send(client, deck, "get_volume", fader);
  send(client, deck, "is_audible", Number(onAir));
}

function send(
  client: VirtualDjOscClient,
  deck: number,
  verb: string,
  value: string | number,
): void {
  client.ingest([`/vdj/deck/${deck}/${verb}`, value]);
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

function reservePort(): Promise<number> {
  const server = net.createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function eventually(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(predicate()).toBe(true);
}
