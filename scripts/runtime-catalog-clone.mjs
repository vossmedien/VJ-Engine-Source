import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { summarizeNetworkSmokeCatalog } from "./network-smoke-catalog.mjs";

const PATH_COLUMNS = [
  "source_path",
  "proxy_path",
  "poster_path",
  "thumbnail_path",
];

export async function cloneRuntimeCatalog({
  maxPhysicalGrowthMb = 512,
  sourceRoot,
  targetRoot,
}) {
  const requestedSource = path.resolve(sourceRoot);
  const source = await fs.realpath(requestedSource);
  const sourcePrefixes = [...new Set([requestedSource, source])];
  const target = await safeTemporaryTarget(targetRoot);
  const sourceDatabasePath = path.join(source, "library.sqlite3");
  const targetDatabasePath = path.join(target, "library.sqlite3");
  await requireFile(sourceDatabasePath);
  await requireMissing(target);

  const diskBefore = await freeDiskBytes(path.dirname(target));
  let targetCreated = false;
  const sourceDatabase = new DatabaseSync(sourceDatabasePath, {
    readOnly: true,
  });

  try {
    const readyRows = sourceDatabase
      .prepare(
        `
        SELECT id, duration_seconds, source_path, proxy_path,
          poster_path, thumbnail_path
        FROM assets
        WHERE status = 'ready'
        ORDER BY id
        `,
      )
      .all();
    const assetDirectories = readyAssetDirectories(readyRows, sourcePrefixes);

    await fs.mkdir(path.join(target, "cache", "assets"), {
      mode: 0o700,
      recursive: true,
    });
    targetCreated = true;
    await backup(sourceDatabase, targetDatabasePath);
    await fs.chmod(targetDatabasePath, 0o600);

    for (const relativeDirectory of assetDirectories) {
      const sourceDirectory = path.join(source, relativeDirectory);
      const targetDirectory = path.join(target, relativeDirectory);
      await fs.mkdir(path.dirname(targetDirectory), {
        mode: 0o700,
        recursive: true,
      });
      await runCommand("cp", ["-cR", sourceDirectory, targetDirectory]);
    }

    rewriteDatabasePaths(targetDatabasePath, sourcePrefixes, target);
    const validation = validateClone(
      targetDatabasePath,
      sourcePrefixes,
      target,
    );
    const diskAfter = await freeDiskBytes(path.dirname(target));
    const physicalGrowthMb = roundedMb(Math.max(0, diskBefore - diskAfter));

    if (physicalGrowthMb > maxPhysicalGrowthMb) {
      throw new Error("runtime-clone-physical-growth-exceeded");
    }

    const catalog = summarizeNetworkSmokeCatalog(target, { sampleLimit: 1 });
    if (!catalog.ok) {
      throw new Error("runtime-clone-catalog-invalid");
    }

    return {
      ok: true,
      assetDirectoryCount: assetDirectories.length,
      catalog: {
        assetCount: catalog.totals.assetCount,
        readyAssetCount: catalog.totals.readyAssetCount,
        readyAssetDurationSeconds: catalog.totals.readyAssetDurationSeconds,
      },
      cloneMethod: "sqlite-backup+apfs-clonefile",
      pathReferencesToSource: validation.pathReferencesToSource,
      physicalGrowthMb,
      playableReadyAssetCount: validation.playableReadyAssetCount,
      remoteTokenCopied: await exists(path.join(target, "remote-token")),
    };
  } catch (error) {
    if (targetCreated) {
      await fs.rm(target, { force: true, recursive: true });
    }
    throw error;
  } finally {
    sourceDatabase.close();
  }
}

function readyAssetDirectories(rows, sourceRoots) {
  const directories = new Set();

  for (const row of rows) {
    for (const column of PATH_COLUMNS) {
      const relative = relativeSourcePath(row[column], sourceRoots);
      const parts = relative?.split(path.sep) ?? [];

      if (parts[0] === "cache" && parts[1] === "assets" && parts[2]) {
        directories.add(path.join(parts[0], parts[1], parts[2]));
      }
    }
  }

  return [...directories].sort();
}

function rewriteDatabasePaths(databasePath, sourceRoots, targetRoot) {
  const database = new DatabaseSync(databasePath);
  const rows = database
    .prepare(`SELECT id, ${PATH_COLUMNS.join(", ")} FROM assets ORDER BY id`)
    .all();
  const update = database.prepare(
    `
    UPDATE assets
    SET ${PATH_COLUMNS.map((column) => `${column} = ?`).join(", ")}
    WHERE id = ?
    `,
  );

  database.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      update.run(
        ...PATH_COLUMNS.map((column) =>
          rewrittenPath(row[column], sourceRoots, targetRoot),
        ),
        row.id,
      );
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  } finally {
    database.close();
  }
}

function validateClone(databasePath, sourceRoots, targetRoot) {
  const database = new DatabaseSync(databasePath, { readOnly: true });

  try {
    const quickCheck = database.prepare("PRAGMA quick_check").get();
    if (quickCheck?.quick_check !== "ok") {
      throw new Error("runtime-clone-database-invalid");
    }

    const rows = database
      .prepare(
        `
        SELECT source_path, proxy_path, poster_path, thumbnail_path
        FROM assets
        WHERE status = 'ready'
        `,
      )
      .all();
    let pathReferencesToSource = 0;
    let playableReadyAssetCount = 0;

    for (const row of rows) {
      const paths = PATH_COLUMNS.map((column) =>
        String(row[column] ?? ""),
      ).filter(Boolean);
      pathReferencesToSource += paths.filter((value) =>
        sourceRoots.some((sourceRoot) => isInside(value, sourceRoot)),
      ).length;
      const playable = [row.proxy_path, row.source_path]
        .map((value) => String(value ?? ""))
        .find((value) => isInside(value, targetRoot));

      if (playable && pathExists(playable)) {
        playableReadyAssetCount += 1;
      }
    }

    if (pathReferencesToSource > 0 || playableReadyAssetCount !== rows.length) {
      throw new Error(
        `runtime-clone-ready-assets-invalid:${pathReferencesToSource}:${playableReadyAssetCount}:${rows.length}`,
      );
    }

    return { pathReferencesToSource, playableReadyAssetCount };
  } finally {
    database.close();
  }
}

function rewrittenPath(value, sourceRoots, targetRoot) {
  const relative = relativeSourcePath(value, sourceRoots);
  return relative === null ? value : path.join(targetRoot, relative);
}

function relativeSourcePath(value, sourceRoots) {
  const candidate = String(value ?? "");
  if (!candidate || !path.isAbsolute(candidate)) {
    return null;
  }

  const sourceRoot = sourceRoots.find((root) => isInside(candidate, root));
  return sourceRoot ? path.relative(sourceRoot, candidate) : null;
}

function isInside(candidate, parent) {
  const relative = path.relative(parent, candidate);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

async function safeTemporaryTarget(targetRoot) {
  const temporaryRoot = await fs.realpath(os.tmpdir());
  const parent = await fs.realpath(path.dirname(path.resolve(targetRoot)));
  const target = path.join(parent, path.basename(path.resolve(targetRoot)));

  if (!isInside(target, temporaryRoot) || target === temporaryRoot) {
    throw new Error("runtime-clone-target-outside-temp");
  }

  return target;
}

async function requireFile(filePath) {
  const stats = await fs.stat(filePath);
  if (!stats.isFile()) {
    throw new Error("runtime-clone-database-missing");
  }
}

async function requireMissing(filePath) {
  if (await exists(filePath)) {
    throw new Error("runtime-clone-target-exists");
  }
}

async function exists(filePath) {
  return await fs
    .access(filePath)
    .then(() => true)
    .catch(() => false);
}

function pathExists(filePath) {
  return Boolean(filePath) && existsSync(filePath);
}

async function freeDiskBytes(directory) {
  const stats = await fs.statfs(directory);
  return Number(stats.bavail) * Number(stats.bsize);
}

function roundedMb(bytes) {
  return Math.round((bytes / 1024 / 1024) * 10) / 10;
}

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-1000);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`runtime-clone-copy-failed:${stderr.trim()}`));
    });
  });
}
