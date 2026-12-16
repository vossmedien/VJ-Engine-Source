import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertOwnedReleaseLock,
  assertReleaseBootstrap,
  assertReleaseLeafBootstrap,
  readReleaseArchiveRecord,
  withReleaseLock,
  writeReleaseArchiveRecord,
} from "./release-lock.mjs";

describe("release lock", () => {
  it("serializes package and smoke owners", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-release-lock-"));
    const lockPath = path.join(root, "release.lock");
    const order = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    try {
      const first = withReleaseLock({
        lockPath,
        pollMs: 5,
        task: async () => {
          order.push("first-start");
          await firstGate;
          order.push("first-end");
        },
      });
      await waitFor(() => order.length === 1);
      const second = withReleaseLock({
        lockPath,
        pollMs: 5,
        task: async () => order.push("second"),
      });

      await delay(20);
      expect(order).toEqual(["first-start"]);
      releaseFirst();
      await Promise.all([first, second]);
      expect(order).toEqual(["first-start", "first-end", "second"]);
    } finally {
      await fs.rm(root, { force: true, recursive: true });
    }
  });

  it("accepts the exact inherited token while its recorded owner is alive", async () => {
    await withTemporaryLock(async (lockPath) => {
      await withReleaseLock({
        lockPath,
        task: async (token) => {
          await expect(
            assertOwnedReleaseLock(lockPath, token),
          ).resolves.toMatchObject({ pid: process.pid, token });
        },
      });
    });
  });

  it("fails closed for missing, malformed, mismatched and dead lock owners", async () => {
    await withTemporaryLock(async (lockPath) => {
      await expect(
        assertReleaseBootstrap({
          environment: {
            VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN: "free-token",
            VJ_ENGINE_RELEASE_LOCK_TOKEN: "free-token",
          },
          lockPath,
        }),
      ).rejects.toThrow("release_lock_owner_missing_or_invalid");

      await fs.mkdir(lockPath, { recursive: true });
      await expect(assertOwnedReleaseLock(lockPath, "token")).rejects.toThrow(
        "release_lock_owner_missing_or_invalid",
      );

      await fs.writeFile(path.join(lockPath, "owner.json"), "not-json");
      await expect(assertOwnedReleaseLock(lockPath, "token")).rejects.toThrow(
        "release_lock_owner_missing_or_invalid",
      );

      await writeOwner(lockPath, { pid: process.pid, token: "actual-token" });
      await expect(
        assertOwnedReleaseLock(lockPath, "wrong-token"),
      ).rejects.toThrow("release_lock_token_mismatch");

      await writeOwner(lockPath, { pid: "not-a-pid", token: "token" });
      await expect(assertOwnedReleaseLock(lockPath, "token")).rejects.toThrow(
        "release_lock_owner_missing_or_invalid",
      );

      await writeOwner(lockPath, { pid: process.pid, token: "token" });
      await expect(
        assertOwnedReleaseLock(lockPath, "token", {
          isProcessAlive: () => false,
        }),
      ).rejects.toThrow("release_lock_owner_not_alive");
    });
  });

  it("requires a matching archive token and trusted archive record", async () => {
    await withTemporaryLock(async (lockPath) => {
      await withReleaseLock({
        lockPath,
        task: async (token) => {
          expect(await readReleaseArchiveRecord(lockPath, token)).toBeNull();
          const result = { archived: ["old-app"] };
          await writeReleaseArchiveRecord(lockPath, token, result, {
            now: () => new Date("2026-08-28T12:00:00.000Z"),
          });

          await expect(
            assertReleaseBootstrap({
              environment: {
                VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN: "wrong",
                VJ_ENGINE_RELEASE_LOCK_TOKEN: token,
              },
              lockPath,
            }),
          ).rejects.toThrow("release_archive_token_mismatch");

          await expect(
            assertReleaseBootstrap({
              environment: {
                VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN: token,
                VJ_ENGINE_RELEASE_LOCK_TOKEN: token,
              },
              lockPath,
            }),
          ).resolves.toMatchObject({
            archiveRecord: { result, token },
            owner: { pid: process.pid, token },
            token,
          });

          const archivePath = path.join(lockPath, "archive.json");
          const forgedRecord = JSON.parse(
            await fs.readFile(archivePath, "utf8"),
          );
          forgedRecord.token = "forged";
          await fs.writeFile(archivePath, JSON.stringify(forgedRecord));
          await expect(
            assertReleaseBootstrap({
              environment: {
                VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN: token,
                VJ_ENGINE_RELEASE_LOCK_TOKEN: token,
              },
              lockPath,
            }),
          ).rejects.toThrow("release_archive_record_invalid");
        },
      });
    });
  });

  it("rejects an unsupported release leaf runtime before reading lock state", async () => {
    await expect(
      assertReleaseLeafBootstrap({
        actualNodeVersion: "22.23.1",
        environment: {},
        lockPath: "/path/that/must/not/be-read",
      }),
    ).rejects.toThrow("requires Node.js 24.x >=24.15.0");
  });

  it("never removes a stale lock implicitly", async () => {
    await withTemporaryLock(async (lockPath) => {
      await fs.mkdir(lockPath, { recursive: true });
      await writeOwner(lockPath, {
        pid: 2_147_483_647,
        token: "dead-owner-token",
      });

      await expect(
        withReleaseLock({
          lockPath,
          pollMs: 1,
          staleAfterMs: 0,
          timeoutMs: 5,
          task: async () => undefined,
        }),
      ).rejects.toThrow("release_lock_stale_requires_explicit_recovery");
      await expect(
        fs.readFile(path.join(lockPath, "owner.json"), "utf8"),
      ).resolves.toContain("dead-owner-token");
    });
  });
});

async function withTemporaryLock(task) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-release-lock-"));
  const lockPath = path.join(root, "release.lock");
  try {
    await task(lockPath);
  } finally {
    await fs.rm(root, { force: true, recursive: true });
  }
}

async function writeOwner(lockPath, owner) {
  await fs.writeFile(
    path.join(lockPath, "owner.json"),
    JSON.stringify({ acquiredAt: new Date().toISOString(), ...owner }),
  );
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await delay(5);
  }

  throw new Error("Timed out waiting for release lock test state.");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
