import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type { EventSetVisualAssetResolver } from "./eventSetApplicationContracts";

export class EventSetVisualAssets implements EventSetVisualAssetResolver {
  private readonly databasePath: string;

  constructor(runtimeRoot: string) {
    this.databasePath = path.join(path.resolve(runtimeRoot), "library.sqlite3");
  }

  forTrack(canonicalTrackId: string, limit = 8): string[] {
    return this.query(
      `
      SELECT links.asset_id, assets.proxy_path
      FROM visual_asset_links AS links
      JOIN assets ON assets.id = links.asset_id
      WHERE links.canonical_track_id = ? AND assets.status = 'ready'
        AND assets.duplicate_of IS NULL AND assets.proxy_path IS NOT NULL
      ORDER BY links.match_score DESC, assets.quality_score DESC,
        assets.updated_at DESC
      LIMIT ?
    `,
      canonicalTrackId,
      safeLimit(limit),
    );
  }

  forPool(versionId: string, limit = 24): string[] {
    return this.query(
      `
      SELECT pool.asset_id, assets.proxy_path
      FROM event_set_pool_assets AS pool
      JOIN assets ON assets.id = pool.asset_id
      WHERE pool.version_id = ? AND assets.status = 'ready'
        AND assets.duplicate_of IS NULL AND assets.proxy_path IS NOT NULL
      ORDER BY assets.quality_score DESC, assets.updated_at DESC
      LIMIT ?
    `,
      versionId,
      safeLimit(limit),
    );
  }

  private query(sql: string, id: string, limit: number): string[] {
    if (!id || !fs.existsSync(this.databasePath)) return [];
    const database = new DatabaseSync(this.databasePath, { readOnly: true });
    try {
      const rows = database.prepare(sql).all(id, limit) as Array<{
        asset_id: string;
        proxy_path: string | null;
      }>;
      return [
        ...new Set(
          rows
            .filter((row) => row.proxy_path && fs.existsSync(row.proxy_path))
            .map((row) => String(row.asset_id)),
        ),
      ];
    } catch {
      return [];
    } finally {
      database.close();
    }
  }
}

function safeLimit(value: number): number {
  return Math.max(1, Math.min(100, Math.floor(value)));
}
