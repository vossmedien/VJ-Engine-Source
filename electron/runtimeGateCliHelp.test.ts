import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("runtime gate CLI help", () => {
  for (const [script, marker] of [
    ["output-memory-soak.mjs", "strict release gate"],
    ["production-mic-cadence-smoke.mjs", "AVFoundation native output engine"],
    ["native-output-live-smoke.mjs", "real\n8-second transition"],
  ] as const) {
    it(`${script} exits before live capacity or process startup`, () => {
      const result = spawnSync(
        process.execPath,
        [path.resolve(__dirname, "..", "scripts", script), "--help"],
        { encoding: "utf8", timeout: 10_000 },
      );

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain(marker);
      expect(result.stdout).not.toContain("live_smoke_system_busy");
    });
  }
});
