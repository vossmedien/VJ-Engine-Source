import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const bridgeRoot = path.resolve(__dirname, "..", "bridges");

describe("bundled DJ bridge resources", () => {
  it("ships a parseable Max patch and its Live API script", () => {
    const patchPath = path.join(bridgeRoot, "ableton", "VJTrackBridge.maxpat");
    const scriptPath = path.join(bridgeRoot, "ableton", "VJTrackBridge.js");
    const patch = JSON.parse(fs.readFileSync(patchPath, "utf8")) as {
      patcher?: { boxes?: Array<{ box?: { text?: string } }> };
    };
    const texts = patch.patcher?.boxes?.map((item) => item.box?.text) ?? [];
    const script = fs.readFileSync(scriptPath, "utf8");

    expect(texts).toEqual(
      expect.arrayContaining([
        "js VJTrackBridge.js",
        "oscformat vj current",
        "oscformat vj plan",
        "oscformat vj clock",
        "udpsend 127.0.0.1 9871",
      ]),
    );
    expect(script).toContain('new LiveAPI("live_set")');
    expect(script).toContain("playing_slot_index");
  });
});
