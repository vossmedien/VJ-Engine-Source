import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";

export function mergeAssetProviderMetadata(options: {
  assetId: string;
  runtimeRoot: string;
  sourceMetadata: Record<string, unknown>;
}): boolean {
  if (!isSafeAssetId(options.assetId)) {
    return false;
  }

  const databasePath = path.join(
    path.resolve(options.runtimeRoot),
    "library.sqlite3",
  );

  if (!fs.existsSync(databasePath)) {
    return false;
  }

  let database: DatabaseSync | null = null;

  try {
    database = new DatabaseSync(databasePath);
    database.exec("PRAGMA busy_timeout = 2500");
    const row = database
      .prepare("SELECT metadata_json FROM assets WHERE id = ? LIMIT 1")
      .get(options.assetId) as { metadata_json?: string } | undefined;

    if (!row) {
      return false;
    }

    const metadata = safeRecord(row.metadata_json);
    const provider = safeRecord(metadata.provider);
    const providerMetadata = safeRecord(provider.metadata);
    const mergedProviderMetadata = {
      ...providerMetadata,
      ...options.sourceMetadata,
    };
    delete mergedProviderMetadata.track_id;
    delete mergedProviderMetadata.track_ids;
    delete mergedProviderMetadata.trackId;
    delete mergedProviderMetadata.trackIds;

    provider.metadata = mergedProviderMetadata;
    metadata.provider = provider;
    database
      .prepare(
        `
        UPDATE assets
        SET metadata_json = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        `,
      )
      .run(JSON.stringify(metadata, sortJsonKeys), options.assetId);

    return true;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

function safeRecord(value: unknown): Record<string, unknown> {
  if (!value) {
    return {};
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return isRecord(parsed) ? { ...parsed } : {};
    } catch {
      return {};
    }
  }

  return isRecord(value) ? { ...value } : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeAssetId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{3,96}$/u.test(value);
}

function sortJsonKeys(_key: string, value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  );
}
