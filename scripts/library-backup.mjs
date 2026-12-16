import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { backup as sqliteBackup, DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const command = args.shift();

if (command === "backup") {
  await backup(parseOptions(args));
} else if (command === "restore") {
  await restore(parseOptions(args));
} else if (command === "smoke") {
  await smoke();
} else {
  printHelp();
  process.exit(command ? 1 : 0);
}

async function backup(options) {
  const dataDir = resolvePath(options["data-dir"] ?? "data");
  const output = resolvePath(
    options.output ??
      path.join(
        "outputs",
        "backups",
        `vj-engine-library-${timestamp()}.tar.gz`,
      ),
  );
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), "vj-backup-stage-"));

  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(
    path.join(stage, "manifest.json"),
    JSON.stringify(buildManifest(dataDir), null, 2),
  );
  await backupDatabaseIfExists(
    path.join(dataDir, "library.sqlite3"),
    path.join(stage, "library.sqlite3"),
  );
  await copyIfExists(
    path.join(dataDir, "cache", "assets"),
    path.join(stage, "cache", "assets"),
  );
  await run("tar", ["-czf", output, "-C", stage, "."]);
  await fs.rm(stage, { force: true, recursive: true });
  console.log(JSON.stringify({ ok: true, backup: output, dataDir }, null, 2));
}

async function restore(options) {
  const dataDir = resolvePath(options["data-dir"] ?? "data");
  const backupPath = resolvePath(required(options.backup, "--backup"));
  const force = options.force === true || options.force === "true";
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), "vj-restore-stage-"));

  await run("tar", ["-xzf", backupPath, "-C", stage]);
  await validateManifest(stage);
  await assertRestoreTarget(dataDir, force);
  await fs.mkdir(path.join(dataDir, "cache"), { recursive: true });
  await copyIfExists(
    path.join(stage, "library.sqlite3"),
    path.join(dataDir, "library.sqlite3"),
  );
  await fs.rm(path.join(dataDir, "cache", "assets"), {
    force: true,
    recursive: true,
  });
  await copyIfExists(
    path.join(stage, "cache", "assets"),
    path.join(dataDir, "cache", "assets"),
  );
  rebaseRestoredAssetPaths(dataDir);
  await fs.rm(stage, { force: true, recursive: true });
  console.log(
    JSON.stringify(
      { ok: true, restored: dataDir, backup: backupPath },
      null,
      2,
    ),
  );
}

async function smoke() {
  const smokeRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-backup-smoke-"),
  );
  const source = path.join(smokeRoot, "source");
  const target = path.join(smokeRoot, "target");
  const backupPath = path.join(smokeRoot, "library.tar.gz");

  await fs.mkdir(path.join(source, "cache", "assets", "asset_smoke"), {
    recursive: true,
  });
  seedSmokeDatabase(path.join(source, "library.sqlite3"));
  await fs.writeFile(
    path.join(source, "cache", "assets", "asset_smoke", "proxy.mp4"),
    "media-placeholder",
  );
  await backup({ "data-dir": source, output: backupPath });
  const manifest = await readBackupManifest(backupPath);

  if (JSON.stringify(manifest).includes(smokeRoot)) {
    throw new Error("Backup manifest leaked a local smoke path.");
  }

  await restore({ "data-dir": target, backup: backupPath });
  await fs.access(path.join(target, "library.sqlite3"));
  await fs.access(
    path.join(target, "cache", "assets", "asset_smoke", "proxy.mp4"),
  );
  const restored = new DatabaseSync(path.join(target, "library.sqlite3"), {
    readOnly: true,
  });
  try {
    const linkCount = restored
      .prepare("SELECT count(*) AS count FROM visual_asset_links")
      .get().count;
    if (linkCount !== 1) {
      throw new Error("Backup restore lost visual asset track links.");
    }
    const restoredAsset = restored
      .prepare("SELECT proxy_path FROM assets WHERE id = 'asset_smoke'")
      .get();
    const expectedProxyPath = path.join(
      target,
      "cache",
      "assets",
      "asset_smoke",
      "proxy.mp4",
    );
    if (restoredAsset.proxy_path !== expectedProxyPath) {
      throw new Error("Backup restore did not rebase the asset cache path.");
    }
  } finally {
    restored.close();
  }
  console.log(JSON.stringify({ ok: true, smokeRoot }, null, 2));
}

function parseOptions(rawArgs) {
  const options = {};

  for (let index = 0; index < rawArgs.length; index += 1) {
    const item = rawArgs[index];

    if (!item.startsWith("--")) {
      continue;
    }

    const key = item.slice(2);
    const next = rawArgs[index + 1];

    if (!next || next.startsWith("--")) {
      options[key] = true;
      continue;
    }

    options[key] = next;
    index += 1;
  }

  return options;
}

function resolvePath(value) {
  return path.resolve(root, value);
}

function required(value, label) {
  if (!value) {
    throw new Error(`${label} is required.`);
  }

  return value;
}

function buildManifest(dataDir) {
  return {
    version: 2,
    app: "vj-engine",
    createdAt: new Date().toISOString(),
    source: "runtime-data",
    sourceName: path.basename(dataDir),
    includes: [
      "library.sqlite3 (including canonical tracks and visual asset links)",
      "cache/assets",
    ],
    excludes: ["logs", "temp", "remote-token", ".env"],
  };
}

async function readBackupManifest(backupPath) {
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), "vj-backup-read-"));

  try {
    await run("tar", ["-xzf", backupPath, "-C", stage, "./manifest.json"]);
    const raw = await fs.readFile(path.join(stage, "manifest.json"), "utf-8");
    return JSON.parse(raw);
  } finally {
    await fs.rm(stage, { force: true, recursive: true });
  }
}

async function validateManifest(stage) {
  const raw = await fs.readFile(path.join(stage, "manifest.json"), "utf-8");
  const manifest = JSON.parse(raw);

  if (![1, 2].includes(manifest.version) || manifest.app !== "vj-engine") {
    throw new Error("Backup manifest is not compatible with VJ Engine.");
  }
}

async function assertRestoreTarget(dataDir, force) {
  if (force) {
    await fs.mkdir(dataDir, { recursive: true });
    return;
  }

  try {
    const entries = await fs.readdir(dataDir);

    if (entries.length > 0) {
      throw new Error(`Restore target is not empty. Use --force: ${dataDir}`);
    }
  } catch (error) {
    if (error.code === "ENOENT") {
      await fs.mkdir(dataDir, { recursive: true });
      return;
    }

    throw error;
  }
}

async function copyIfExists(source, target) {
  try {
    await fs.cp(source, target, { recursive: true });
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

async function backupDatabaseIfExists(source, target) {
  try {
    await fs.access(source);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  const database = new DatabaseSync(source, { readOnly: true });
  try {
    await sqliteBackup(database, target);
  } finally {
    database.close();
  }
}

function seedSmokeDatabase(databasePath) {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        proxy_path TEXT,
        poster_path TEXT,
        thumbnail_path TEXT
      );
      CREATE TABLE canonical_tracks (id TEXT PRIMARY KEY);
      CREATE TABLE visual_asset_links (
        canonical_track_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        source TEXT NOT NULL,
        PRIMARY KEY (canonical_track_id, asset_id, source)
      );
      INSERT INTO assets VALUES (
        'asset_smoke',
        '${sqlString(path.join(path.dirname(databasePath), "cache", "assets", "asset_smoke", "proxy.mp4"))}',
        NULL,
        NULL
      );
      INSERT INTO canonical_tracks VALUES ('track_smoke');
      INSERT INTO visual_asset_links VALUES (
        'track_smoke', 'asset_smoke', 'uploads:manual'
      );
    `);
  } finally {
    database.close();
  }
}

function rebaseRestoredAssetPaths(dataDir) {
  const databasePath = path.join(dataDir, "library.sqlite3");
  let database;

  try {
    database = new DatabaseSync(databasePath);
    const columns = new Set(
      database
        .prepare("PRAGMA table_info(assets)")
        .all()
        .map((row) => row.name),
    );
    const pathColumns = ["proxy_path", "poster_path", "thumbnail_path"].filter(
      (column) => columns.has(column),
    );
    if (!pathColumns.length) return;

    const rows = database
      .prepare(`SELECT id, ${pathColumns.join(", ")} FROM assets`)
      .all();
    const updates = pathColumns.map((column) => ({
      column,
      statement: database.prepare(
        `UPDATE assets SET ${column} = ? WHERE id = ?`,
      ),
    }));

    database.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        for (const { column, statement } of updates) {
          const currentPath = row[column];
          if (typeof currentPath !== "string" || !currentPath.trim()) continue;
          const rebasedPath = path.join(
            dataDir,
            "cache",
            "assets",
            String(row.id),
            path.basename(currentPath),
          );
          statement.run(rebasedPath, row.id);
        }
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  } finally {
    database?.close();
  }
}

function sqlString(value) {
  return String(value).replaceAll("'", "''");
}

function run(commandName, commandArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandName, commandArgs, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${commandName} failed with code ${code}: ${stderr}`));
    });
  });
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function printHelp() {
  console.log(`
Usage:
  node scripts/library-backup.mjs backup --data-dir data --output outputs/backups/library.tar.gz
  node scripts/library-backup.mjs restore \\
    --backup outputs/backups/library.tar.gz \\
    --data-dir data \\
    --force
  node scripts/library-backup.mjs smoke
`);
}
