#!/usr/bin/env node
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const options = parseOptions(process.argv.slice(2));
if (options.help === true) {
  printHelp();
  process.exit(0);
}

const backupPath = path.resolve(required(options.backup, "--backup"));
const dataDir = path.resolve(required(options["data-dir"], "--data-dir"));
const targetPath = path.join(dataDir, "library.sqlite3");
const require = createRequire(import.meta.url);
const { restoreVerifiedSqliteMigrationBackup } = require(
  path.join(root, "dist-electron", "sqliteMigrationBackup.js"),
);

restoreVerifiedSqliteMigrationBackup({ backupPath, targetPath });
console.log(
  JSON.stringify(
    {
      ok: true,
      restoredDatabase: targetPath,
      sourceBackup: backupPath,
    },
    null,
    2,
  ),
);

function parseOptions(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index];
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = args[index + 1];
    if (!next || next.startsWith("--")) {
      parsed[key] = true;
      continue;
    }
    parsed[key] = next;
    index += 1;
  }
  return parsed;
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required.`);
  }
  return value;
}

function printHelp() {
  console.log(`
Usage:
  pnpm event-set:migration-restore -- \\
    --backup /path/to/library-pre-event-sets-....sqlite3 \\
    --data-dir /path/to/empty-restore-directory

The target library.sqlite3 must not exist. Stop VJ Engine before replacing data.
`);
}
