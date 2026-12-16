import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiVideoJobs } from "./aiVideoJobs";
import type { CuratorJobs } from "./curatorJobs";
import type { EventSetRuntime } from "./eventSetRuntime";
import { createMainEventSetRuntime } from "./mainEventSetRuntime";

vi.mock("electron", () => ({
  safeStorage: {
    decryptString: (value: Buffer) => value.toString("utf8"),
    encryptString: (value: string) => Buffer.from(value),
    isEncryptionAvailable: () => true,
  },
}));

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("createMainEventSetRuntime", () => {
  it("does not emit status until the owner has assigned and started it", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-main-event-runtime-"),
    );
    roots.push(root);
    let ownerAssigned = false;
    let emissionCount = 0;

    const runtime: EventSetRuntime = createMainEventSetRuntime({
      runtimeRoot: root,
      appVersion: "1.0.0-test",
      curatorJobs: fakeCuratorJobs(),
      aiVideoJobs: fakeAiVideoJobs(),
      onStatus: () => {
        emissionCount += 1;
        expect(ownerAssigned).toBe(true);
      },
    });

    expect(emissionCount).toBe(0);
    ownerAssigned = true;
    runtime.start();
    expect(emissionCount).toBe(1);
    runtime.stop();
  });
});

function fakeCuratorJobs(): CuratorJobs {
  return {
    start: vi.fn(),
    get: vi.fn(() => null),
    cancel: vi.fn(() => null),
  } as unknown as CuratorJobs;
}

function fakeAiVideoJobs(): AiVideoJobs {
  return {
    startEventRun: vi.fn(),
    getEventRun: vi.fn(() => null),
    cancelEventRun: vi.fn(() => null),
  } as unknown as AiVideoJobs;
}
