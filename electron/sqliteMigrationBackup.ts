import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "./sqliteDatabase";

export interface SqliteMigrationBackupOptions {
  database: DatabaseSync;
  databasePath: string;
  backupRoot: string;
  filePrefix: string;
}

export interface SqliteMigrationRestoreOptions {
  backupPath: string;
  targetPath: string;
}

export function createVerifiedSqliteMigrationBackup(
  options: SqliteMigrationBackupOptions,
): string | null {
  const sourcePath = path.resolve(options.databasePath);
  if (!fs.existsSync(sourcePath) || fs.statSync(sourcePath).size === 0) {
    return null;
  }

  const backupRoot = path.resolve(options.backupRoot);
  fs.mkdirSync(backupRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = randomUUID().slice(0, 8);
  const backupPath = path.join(
    backupRoot,
    `${options.filePrefix}-${stamp}-${suffix}.sqlite3`,
  );

  try {
    options.database.exec(`VACUUM INTO '${sqlString(backupPath)}'`);
    assertSqliteIntegrity(backupPath);
    return backupPath;
  } catch (error) {
    fs.rmSync(backupPath, { force: true });
    throw error;
  }
}

export function restoreVerifiedSqliteMigrationBackup(
  options: SqliteMigrationRestoreOptions,
): string {
  const backupPath = path.resolve(options.backupPath);
  const targetPath = path.resolve(options.targetPath);
  if (backupPath === targetPath) throw new Error("migration_restore_same_path");
  if (fs.existsSync(targetPath))
    throw new Error("migration_restore_target_exists");

  assertSqliteIntegrity(backupPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.restore-${randomUUID()}.tmp`;
  try {
    fs.copyFileSync(backupPath, temporaryPath, fs.constants.COPYFILE_EXCL);
    assertSqliteIntegrity(temporaryPath);
    fs.renameSync(temporaryPath, targetPath);
    return targetPath;
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    throw error;
  }
}

export function assertSqliteIntegrity(databasePath: string): void {
  const database = new DatabaseSync(path.resolve(databasePath), {
    readOnly: true,
  });
  try {
    const rows = database.prepare("PRAGMA integrity_check").all() as Array<{
      integrity_check: string;
    }>;
    const valid =
      rows.length === 1 && rows[0]?.integrity_check.toLowerCase() === "ok";
    if (!valid) throw new Error("sqlite_integrity_check_failed");
  } finally {
    database.close();
  }
}

function sqlString(value: string): string {
  return value.replaceAll("'", "''");
}
