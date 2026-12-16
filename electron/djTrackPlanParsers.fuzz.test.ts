import { describe, expect, it } from "vitest";
import {
  parseDelimitedPlan,
  parseM3uPlan,
  parsePlsPlan,
  parseRekordboxXml,
  parseTraktorNml,
} from "./djTrackPlanParsers";
import { parseSeratoCrate } from "./seratoCrateParser";

describe("DJ track plan parser fuzz cases", () => {
  it("keeps malformed text formats bounded and exception-free", () => {
    const random = deterministicRandom(0x51a7c0de);
    for (let sample = 0; sample < 120; sample += 1) {
      const text = randomText(random, 32 + Math.floor(random() * 2_048));
      const results = [
        parseDelimitedPlan(text, "file-import"),
        parseM3uPlan(text, "file-import"),
        parsePlsPlan(text, "file-import"),
        parseRekordboxXml(text),
        parseTraktorNml(text),
      ];
      for (const tracks of results) {
        expect(tracks.length).toBeLessThanOrEqual(250);
      }
    }
  });

  it("fails closed on malformed binary crate record boundaries", () => {
    const random = deterministicRandom(0x5e7a70);
    for (let sample = 0; sample < 120; sample += 1) {
      const buffer = Buffer.alloc(8 + Math.floor(random() * 1_024));
      for (let index = 0; index < buffer.length; index += 1) {
        buffer[index] = Math.floor(random() * 256);
      }
      try {
        expect(parseSeratoCrate(buffer).length).toBeLessThanOrEqual(250);
      } catch (cause) {
        expect((cause as Error).message).toMatch(/^serato_crate_/u);
      }
    }
  });
});

function deterministicRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function randomText(random: () => number, length: number): string {
  const alphabet =
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<>="%,;:\\/[]\n\r\t\0';
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += alphabet[Math.floor(random() * alphabet.length)];
  }
  return value;
}
