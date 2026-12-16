import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseIphoneLockState,
  parsePhysicalIphoneDeviceStatus,
  readIphoneLockState,
} from "./iphone-device-status.mjs";

const temporaryRoots = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("iPhone device status", () => {
  it("keeps only non-identifying lock state fields", () => {
    expect(
      parseIphoneLockState({
        result: {
          deviceIdentifier: "839E273D-7C25-5B8C-983D-CBA20BA3E3F5",
          passcodeRequired: true,
          unlockedSinceBoot: true,
        },
      }),
    ).toEqual({ passcodeRequired: true, unlockedSinceBoot: true });
  });

  it("reads the supported devicectl JSON output and removes the staging file", async () => {
    const temporaryRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "vj-iphone-status-test-"),
    );
    temporaryRoots.push(temporaryRoot);
    const runCommand = vi.fn(async (_command, commandArgs) => {
      const outputPath = commandArgs[commandArgs.indexOf("--json-output") + 1];
      await fs.writeFile(
        outputPath,
        JSON.stringify({
          result: {
            deviceLockState: {
              passcodeRequired: false,
              unlockedSinceBoot: true,
            },
          },
        }),
      );
    });

    await expect(
      readIphoneLockState("Servusla", { runCommand, temporaryRoot }),
    ).resolves.toEqual({
      passcodeRequired: false,
      unlockedSinceBoot: true,
    });
    expect(runCommand).toHaveBeenCalledWith("xcrun", [
      "devicectl",
      "device",
      "info",
      "lockState",
      "--device",
      "Servusla",
      "--json-output",
      expect.stringContaining("lock-state.json"),
      "--quiet",
    ]);
    await expect(fs.readdir(temporaryRoot)).resolves.toEqual([]);
  });

  it("rejects malformed device output", () => {
    expect(() => parseIphoneLockState({ result: {} })).toThrow(
      "devicectl returned no iPhone lock state",
    );
  });

  it.each(["connected", "available (paired)"])(
    "accepts the paired devicectl state %s",
    (state) => {
      expect(
        parsePhysicalIphoneDeviceStatus(
          "Servusla",
          `Servusla   Servusla.coredevice.local   device-id   ${state}   iPhone 16 Pro Max (iPhone17,2)`,
        ),
      ).toEqual({
        available: true,
        model: "iPhone 16 Pro Max (iPhone17,2)",
        name: "Servusla",
        paired: true,
        reality: "physical",
      });
    },
  );

  it("rejects unavailable and missing devices", () => {
    expect(
      parsePhysicalIphoneDeviceStatus(
        "Servusla",
        "Servusla   Servusla.coredevice.local   device-id   unavailable   iPhone 16 Pro Max (iPhone17,2)",
      ),
    ).toMatchObject({ available: false, paired: false });
    expect(parsePhysicalIphoneDeviceStatus("Servusla", "")).toMatchObject({
      available: false,
      paired: false,
    });
  });
});
