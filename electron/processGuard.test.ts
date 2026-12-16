import { beforeAll, describe, expect, it } from "vitest";

type ProcessSnapshot = {
  cpuPercent: number;
  processes: Array<{
    cpuPercent: number;
    kind: string;
    pid: number;
    ppid: number;
    rssKb: number;
  }>;
  rssKb: number;
};

type ProcessGuard = {
  processTreeSnapshotFromTable: (
    rootPid: number,
    output: string,
  ) => ProcessSnapshot | null;
};

let guard: ProcessGuard;

beforeAll(async () => {
  // @ts-expect-error Process support files intentionally remain plain ESM.
  guard = await import("../scripts/process-guard.mjs");
});

describe("process guard diagnostics", () => {
  it("classifies descendants without retaining command lines or secrets", () => {
    const snapshot = guard.processTreeSnapshotFromTable(
      100,
      [
        "100 1 100000 3.5 /opt/homebrew/bin/node pnpm exec electron .",
        "101 100 200000 4.0 /Applications/Electron.app/Contents/MacOS/Electron .",
        "102 101 300000 12.5 VJ Engine Helper (Renderer) --type=renderer --token=secret",
        "103 101 400000 20.0 /opt/homebrew/bin/ffmpeg -i input.mov",
        "104 101 50000 2.0 /opt/homebrew/bin/python3 -m vj_engine curator",
        "999 1 900000 90.0 /Applications/Unrelated.app/Contents/MacOS/Unrelated",
      ].join("\n"),
    );

    expect(snapshot).toMatchObject({
      processes: expect.arrayContaining([
        expect.objectContaining({
          cpuPercent: 20,
          kind: "ffmpeg",
          pid: 103,
        }),
        expect.objectContaining({ kind: "electron-renderer", pid: 102 }),
        expect.objectContaining({ kind: "electron-main", pid: 101 }),
        expect.objectContaining({ kind: "curator", pid: 104 }),
        expect.objectContaining({ kind: "node", pid: 100 }),
      ]),
      cpuPercent: 42,
      rssKb: 1_050_000,
    });
    expect(snapshot?.processes).toHaveLength(5);
    expect(JSON.stringify(snapshot)).not.toContain("secret");
    expect(JSON.stringify(snapshot)).not.toContain("command");
  });

  it("returns null when the root process is absent", () => {
    expect(
      guard.processTreeSnapshotFromTable(42, "100 1 100 node app.mjs"),
    ).toBeNull();
  });

  it("keeps compatibility with process tables without CPU data", () => {
    expect(
      guard.processTreeSnapshotFromTable(100, "100 1 256 node app.mjs"),
    ).toMatchObject({ cpuPercent: 0, rssKb: 256 });
  });
});
