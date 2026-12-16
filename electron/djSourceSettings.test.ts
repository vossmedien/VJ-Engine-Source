import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DjSourceSettings } from "./djSourceSettings";

let root = "";

afterEach(() => {
  if (root) fs.rmSync(root, { force: true, recursive: true });
});

describe("DJ source settings", () => {
  it("persists an explicit source without leaking unrelated configuration", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-dj-settings-"));
    const settings = new DjSourceSettings(root);
    settings.update({ mode: "manual", sourceId: "traktor" }, ["traktor"]);

    expect(settings.read()).toMatchObject({
      mode: "manual",
      selectedSourceId: "traktor",
    });
    expect(
      fs.statSync(path.join(root, "dj-source-settings.json")).mode & 0o777,
    ).toBe(0o600);
  });

  it("rejects an unknown manual source and returns clean auto defaults", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-dj-settings-"));
    const settings = new DjSourceSettings(root);
    expect(settings.read()).toMatchObject({
      mode: "auto",
      selectedSourceId: null,
    });
    expect(() =>
      settings.update({ mode: "manual", sourceId: "unknown" }, ["traktor"]),
    ).toThrow("track_source_required");
  });
});
