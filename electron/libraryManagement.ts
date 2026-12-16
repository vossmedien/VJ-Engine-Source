import { ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { SQLInputValue } from "./sqliteDatabase";
import {
  addAssetTag,
  type AssetPathRow,
  assetExists,
  deleteAssetFiles,
  deleteAssetRows,
  ensureSchema,
  ensureTagSchema,
  isInside,
  libraryDatabasePath,
  type LibraryFolderRow,
  readFolder,
  recordUserRejectedProviderAsset,
  removeAssetTags,
  rowToFolder,
  sanitizeAssetId,
  sanitizeAssetTitle,
  sanitizeFolderId,
  sanitizeFolderName,
  tableExists,
  userAcceptedTag,
  uniqueFolderId,
  withDatabase,
} from "./libraryManagementStore";
import { reviewTagLabels } from "./libraryReviewRules";

export type LibraryFolder = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type LibraryAssetPatch = {
  title?: unknown;
  folderId?: unknown;
};

export type LibraryManagementIpcOptions = {
  getRuntimeRoot: () => string;
  refreshLibrary: () => unknown;
};

export type LibraryAssetDeletion = {
  assetId: string;
  pathsToDelete: string[];
  root: string;
};

export function registerLibraryManagementIpc(
  options: LibraryManagementIpcOptions,
): void {
  ipcMain.handle("library:listFolders", () =>
    listLibraryFolders(options.getRuntimeRoot()),
  );
  ipcMain.handle("library:createFolder", (_event, name: unknown) =>
    createLibraryFolder(options.getRuntimeRoot(), name),
  );
  ipcMain.handle(
    "library:renameFolder",
    (_event, folderId: unknown, name: unknown) =>
      renameLibraryFolder(options.getRuntimeRoot(), folderId, name),
  );
  ipcMain.handle(
    "library:updateAsset",
    (_event, assetId: unknown, patch: LibraryAssetPatch) => {
      updateLibraryAsset(options.getRuntimeRoot(), assetId, patch);
      return options.refreshLibrary();
    },
  );
  ipcMain.handle("library:deleteAsset", (_event, assetId: unknown) => {
    const deletion = removeLibraryAssetFromDatabase(
      options.getRuntimeRoot(),
      assetId,
    );
    const nextState = options.refreshLibrary();

    scheduleLibraryAssetFileDeletion(deletion);
    return nextState;
  });
  ipcMain.handle("library:acceptReview", (_event, assetId: unknown) => {
    acceptLibraryAssetReview(options.getRuntimeRoot(), assetId);
    return options.refreshLibrary();
  });
}

export function ensureLibraryManagementSchema(runtimeRoot: string): void {
  const databasePath = libraryDatabasePath(runtimeRoot);

  if (!fs.existsSync(databasePath)) {
    return;
  }

  withDatabase(databasePath, (database) => {
    ensureSchema(database);
  });
}

export function listLibraryFolders(runtimeRoot: string): LibraryFolder[] {
  const databasePath = libraryDatabasePath(runtimeRoot);

  if (!fs.existsSync(databasePath)) {
    return [];
  }

  return withDatabase(databasePath, (database) => {
    ensureSchema(database);

    return (
      database
        .prepare(
          `
          SELECT id, name, created_at, updated_at
          FROM library_folders
          ORDER BY name COLLATE NOCASE ASC
          `,
        )
        .all() as LibraryFolderRow[]
    ).map(rowToFolder);
  });
}

export function createLibraryFolder(
  runtimeRoot: string,
  rawName: unknown,
): LibraryFolder {
  const databasePath = libraryDatabasePath(runtimeRoot);
  const name = sanitizeFolderName(rawName);

  return withDatabase(databasePath, (database) => {
    ensureSchema(database);

    const id = uniqueFolderId(database, name);
    database
      .prepare(
        `
        INSERT INTO library_folders (id, name)
        VALUES (?, ?)
        `,
      )
      .run(id, name);

    return readFolder(database, id);
  });
}

export function renameLibraryFolder(
  runtimeRoot: string,
  folderId: unknown,
  rawName: unknown,
): LibraryFolder {
  const databasePath = libraryDatabasePath(runtimeRoot);
  const id = sanitizeFolderId(folderId);
  const name = sanitizeFolderName(rawName);

  return withDatabase(databasePath, (database) => {
    ensureSchema(database);
    database
      .prepare(
        `
        UPDATE library_folders
        SET name = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        `,
      )
      .run(name, id);

    return readFolder(database, id);
  });
}

export function updateLibraryAsset(
  runtimeRoot: string,
  assetId: unknown,
  patch: LibraryAssetPatch,
): void {
  const databasePath = libraryDatabasePath(runtimeRoot);
  const id = sanitizeAssetId(assetId);
  const updates: string[] = [];
  const values: SQLInputValue[] = [];

  if (Object.hasOwn(patch, "title")) {
    updates.push("title = ?");
    values.push(sanitizeAssetTitle(patch.title));
  }

  if (Object.hasOwn(patch, "folderId")) {
    const folderId = patch.folderId ? sanitizeFolderId(patch.folderId) : null;
    updates.push("folder_id = ?");
    values.push(folderId);
  }

  if (updates.length === 0) {
    return;
  }

  withDatabase(databasePath, (database) => {
    ensureSchema(database);
    updates.push("updated_at = CURRENT_TIMESTAMP");
    values.push(id);
    database
      .prepare(
        `
        UPDATE assets
        SET ${updates.join(", ")}
        WHERE id = ?
        `,
      )
      .run(...values);
  });
}

export function deleteLibraryAsset(
  runtimeRoot: string,
  assetId: unknown,
): void {
  const deletion = removeLibraryAssetFromDatabase(runtimeRoot, assetId);
  deleteLibraryAssetFiles(deletion);
}

export function removeLibraryAssetFromDatabase(
  runtimeRoot: string,
  assetId: unknown,
): LibraryAssetDeletion {
  const root = path.resolve(runtimeRoot);
  const databasePath = libraryDatabasePath(root);
  const id = sanitizeAssetId(assetId);
  const pathsToDelete = new Set<string>();

  withDatabase(databasePath, (database) => {
    database.exec("PRAGMA foreign_keys = ON");
    ensureSchema(database);

    if (!tableExists(database, "assets")) {
      return;
    }

    const row = database
      .prepare(
        `
        SELECT
          assets.id,
          assets.provider_id,
          assets.title,
          assets.source_path,
          assets.proxy_path,
          assets.poster_path,
          assets.thumbnail_path,
          assets.metadata_json,
          downloads.source_url AS download_source_url
        FROM assets
        LEFT JOIN downloads ON downloads.asset_id = assets.id
        WHERE assets.id = ?
        LIMIT 1
        `,
      )
      .get(id) as AssetPathRow | undefined;

    if (!row) {
      return;
    }

    for (const value of Object.values(row)) {
      const candidate = typeof value === "string" ? path.resolve(value) : "";

      if (candidate && isInside(root, candidate)) {
        pathsToDelete.add(candidate);
      }
    }

    recordUserRejectedProviderAsset(database, row);
    deleteAssetRows(database, id);
    database.prepare("DELETE FROM assets WHERE id = ?").run(id);
  });

  return {
    assetId: id,
    pathsToDelete: [...pathsToDelete],
    root,
  };
}

export function scheduleLibraryAssetFileDeletion(
  deletion: LibraryAssetDeletion,
): void {
  setTimeout(() => {
    try {
      deleteLibraryAssetFiles(deletion);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Library file delete failed: ${message}`);
    }
  }, 0);
}

export function deleteLibraryAssetFiles(deletion: LibraryAssetDeletion): void {
  deleteAssetFiles(deletion.root, deletion.assetId, deletion.pathsToDelete);
}

export function acceptLibraryAssetReview(
  runtimeRoot: string,
  assetId: unknown,
): void {
  const databasePath = libraryDatabasePath(runtimeRoot);
  const id = sanitizeAssetId(assetId);

  withDatabase(databasePath, (database) => {
    database.exec("PRAGMA foreign_keys = ON");
    ensureSchema(database);
    ensureTagSchema(database);

    if (!assetExists(database, id)) {
      throw new Error("Library asset not found.");
    }

    removeAssetTags(database, id, reviewTagLabels);
    addAssetTag(database, id, userAcceptedTag);
  });
}
