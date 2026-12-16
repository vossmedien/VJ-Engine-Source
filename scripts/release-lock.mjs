import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { assertReleaseNodeVersion } from "./release-node-preflight.mjs";

const OWNER_FILE = "owner.json";
const ARCHIVE_FILE = "archive.json";

export async function withReleaseLock(options) {
  const token = randomUUID();
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 30 * 60 * 1000;
  const pollMs = options.pollMs ?? 500;
  const staleAfterMs = options.staleAfterMs ?? 30 * 60 * 1000;

  await acquireLock({
    lockPath: options.lockPath,
    pollMs,
    staleAfterMs,
    startedAt,
    timeoutMs,
    token,
  });

  try {
    return await options.task(token);
  } finally {
    await releaseOwnedLock(options.lockPath, token);
  }
}

export async function assertOwnedReleaseLock(
  lockPath,
  token,
  { isProcessAlive = processIsAlive } = {},
) {
  const normalizedToken = typeof token === "string" ? token.trim() : "";
  if (!normalizedToken) {
    throw new Error("release_lock_token_missing");
  }

  const owner = await readOwner(lockPath);
  if (
    !owner ||
    typeof owner.token !== "string" ||
    !owner.token ||
    !Number.isInteger(owner.pid) ||
    owner.pid <= 0
  ) {
    throw new Error(`release_lock_owner_missing_or_invalid: ${lockPath}`);
  }
  if (owner.token !== normalizedToken) {
    throw new Error(`release_lock_token_mismatch: ${lockPath}`);
  }
  if (!isProcessAlive(owner.pid)) {
    throw new Error(`release_lock_owner_not_alive: pid=${owner.pid}`);
  }
  return owner;
}

export async function readReleaseArchiveRecord(lockPath, token) {
  const owner = await assertOwnedReleaseLock(lockPath, token);
  let record;
  try {
    record = JSON.parse(
      await fs.readFile(path.join(lockPath, ARCHIVE_FILE), "utf8"),
    );
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new Error(`release_archive_record_invalid: ${lockPath}`, {
      cause: error,
    });
  }
  if (
    !record ||
    record.token !== token ||
    record.ownerPid !== owner.pid ||
    typeof record.archivedAt !== "string" ||
    !record.archivedAt
  ) {
    throw new Error(`release_archive_record_invalid: ${lockPath}`);
  }
  return record;
}

export async function writeReleaseArchiveRecord(
  lockPath,
  token,
  result,
  { now = () => new Date() } = {},
) {
  const owner = await assertOwnedReleaseLock(lockPath, token);
  const record = {
    archivedAt: now().toISOString(),
    ownerPid: owner.pid,
    result: result ?? null,
    token,
  };
  await fs.writeFile(
    path.join(lockPath, ARCHIVE_FILE),
    `${JSON.stringify(record, null, 2)}\n`,
    { flag: "wx", mode: 0o600 },
  );
  return record;
}

export async function assertReleaseBootstrap({ environment, lockPath }) {
  const token = environment.VJ_ENGINE_RELEASE_LOCK_TOKEN?.trim();
  const owner = await assertOwnedReleaseLock(lockPath, token);
  const archiveToken =
    environment.VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN?.trim();
  if (archiveToken !== token) {
    throw new Error(`release_archive_token_mismatch: ${lockPath}`);
  }
  const archiveRecord = await readReleaseArchiveRecord(lockPath, token);
  if (!archiveRecord) {
    throw new Error(`release_archive_record_missing: ${lockPath}`);
  }
  return { archiveRecord, owner, token };
}

export async function assertReleaseLeafBootstrap({
  actualNodeVersion = process.versions.node,
  environment,
  lockPath,
}) {
  const nodePreflight = assertReleaseNodeVersion(actualNodeVersion);
  const bootstrap = await assertReleaseBootstrap({ environment, lockPath });
  return { ...bootstrap, nodePreflight };
}

async function acquireLock(options) {
  await fs.mkdir(path.dirname(options.lockPath), { recursive: true });
  while (true) {
    try {
      await fs.mkdir(options.lockPath, { recursive: false });
      try {
        await writeOwner(options.lockPath, options.token);
      } catch (error) {
        await fs.rm(options.lockPath, { force: true, recursive: true });
        throw error;
      }
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") {
        throw error;
      }
    }

    if (await staleLock(options.lockPath, options.staleAfterMs)) {
      throw new Error(
        `release_lock_stale_requires_explicit_recovery: ${options.lockPath}`,
      );
    }

    if (Date.now() - options.startedAt >= options.timeoutMs) {
      throw new Error(
        `Timed out waiting for release lock: ${options.lockPath}`,
      );
    }

    await delay(options.pollMs);
  }
}

async function writeOwner(lockPath, token) {
  await fs.writeFile(
    path.join(lockPath, OWNER_FILE),
    JSON.stringify({
      acquiredAt: new Date().toISOString(),
      pid: process.pid,
      token,
    }),
    { flag: "wx" },
  );
}

async function staleLock(lockPath, staleAfterMs) {
  const owner = await readOwner(lockPath);

  if (owner && Number.isInteger(owner.pid)) {
    return !processIsAlive(owner.pid);
  }

  const stats = await fs.stat(lockPath).catch(() => null);
  return Boolean(stats && Date.now() - stats.mtimeMs >= staleAfterMs);
}

async function releaseOwnedLock(lockPath, token) {
  const owner = await readOwner(lockPath);

  if (owner?.token === token) {
    await fs.rm(lockPath, { force: true, recursive: true });
  }
}

async function readOwner(lockPath) {
  try {
    return JSON.parse(
      await fs.readFile(path.join(lockPath, OWNER_FILE), "utf8"),
    );
  } catch {
    return null;
  }
}

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
