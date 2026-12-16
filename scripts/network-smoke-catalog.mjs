import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_SAMPLE_LIMIT = 3;
const MAX_TITLE_LENGTH = 160;

export function summarizeNetworkSmokeCatalog(
  runtimeRoot,
  { sampleLimit = DEFAULT_SAMPLE_LIMIT } = {},
) {
  const databasePath = path.join(runtimeRoot, "library.sqlite3");
  if (!fs.existsSync(databasePath)) {
    return { error: "catalog-database-unavailable", ok: false };
  }

  const database = new DatabaseSync(databasePath);
  try {
    if (!hasRequiredTables(database)) {
      return { error: "catalog-schema-unavailable", ok: false };
    }

    const boundedSampleLimit = boundedLimit(sampleLimit);
    const providers = {};
    const assetGroups = database
      .prepare(
        `
        SELECT
          provider_id AS providerId,
          status,
          COUNT(*) AS count,
          COALESCE(SUM(duration_seconds), 0) AS durationSeconds
        FROM assets
        GROUP BY provider_id, status
        ORDER BY provider_id, status
        `,
      )
      .all();
    const candidateGroups = database
      .prepare(
        `
        SELECT provider_id AS providerId, status, COUNT(*) AS count
        FROM provider_candidates
        GROUP BY provider_id, status
        ORDER BY provider_id, status
        `,
      )
      .all();

    for (const group of assetGroups) {
      const provider = providerSummary(providers, group.providerId);
      provider.assets[group.status] = {
        count: finiteNumber(group.count),
        durationSeconds: roundedNumber(group.durationSeconds),
        samples: database
          .prepare(
            `
            SELECT title, duration_seconds AS durationSeconds
            FROM assets
            WHERE provider_id = ? AND status = ?
            ORDER BY updated_at DESC, id
            LIMIT ?
            `,
          )
          .all(group.providerId, group.status, boundedSampleLimit)
          .map((row) => ({
            durationSeconds: roundedNumber(row.durationSeconds),
            title: safeTitle(row.title),
          })),
      };
    }

    for (const group of candidateGroups) {
      const provider = providerSummary(providers, group.providerId);
      provider.candidates[group.status] = {
        count: finiteNumber(group.count),
        samples: database
          .prepare(
            `
            SELECT title, score
            FROM provider_candidates
            WHERE provider_id = ? AND status = ?
            ORDER BY updated_at DESC, id
            LIMIT ?
            `,
          )
          .all(group.providerId, group.status, boundedSampleLimit)
          .map((row) => ({
            score: roundedNumber(row.score),
            title: safeTitle(row.title),
          })),
      };
    }

    const totals = database
      .prepare(
        `
        SELECT
          COUNT(*) AS assetCount,
          SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS readyAssetCount,
          SUM(CASE WHEN status = 'ready' THEN duration_seconds ELSE 0 END)
            AS readyAssetDurationSeconds
        FROM assets
        `,
      )
      .get();

    return {
      ok: true,
      providers,
      sampleLimit: boundedSampleLimit,
      totals: {
        assetCount: finiteNumber(totals?.assetCount),
        candidateCount: candidateGroups.reduce(
          (sum, group) => sum + finiteNumber(group.count),
          0,
        ),
        readyAssetCount: finiteNumber(totals?.readyAssetCount),
        readyAssetDurationSeconds: roundedNumber(
          totals?.readyAssetDurationSeconds,
        ),
      },
    };
  } catch {
    return { error: "catalog-query-failed", ok: false };
  } finally {
    database.close();
  }
}

function hasRequiredTables(database) {
  const rows = database
    .prepare(
      `
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name IN ('assets', 'provider_candidates')
      `,
    )
    .all();

  return new Set(rows.map((row) => row.name)).size === 2;
}

function providerSummary(providers, providerId) {
  const id = String(providerId || "unknown");
  providers[id] ??= { assets: {}, candidates: {} };
  return providers[id];
}

function boundedLimit(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.max(1, Math.min(number, 10)) : 3;
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function roundedNumber(value) {
  return Math.round(finiteNumber(value) * 1000) / 1000;
}

function safeTitle(value) {
  const redacted = String(value ?? "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(
      /((?:api[_-]?key|access[_-]?token|client[_-]?secret|refresh[_-]?token)\s*[:=]\s*)\S+/gi,
      "$1[redacted]",
    )
    .replace(/\b(?:AIza|sk-)[A-Za-z0-9_-]{12,}\b/g, "[redacted]")
    .replace(/(bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[redacted]");

  return [...redacted]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 ? " " : character;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
}
