import fs from "node:fs/promises";
import path from "node:path";

const migrationFiles = new Set([
  "electron/eventSetDatabaseSchema.ts",
  "worker/vj_engine/database.py",
]);
const migrationFixtureFiles = new Set([
  "scripts/set-autopilot-long-runtime-smoke.mjs",
  "scripts/set-autopilot-long-runtime-smoke-seed.mjs",
]);
const secretRedactionFiles = new Set(["electron/workerFailure.ts"]);

const removedTrackLinkTable = ["track", "clip", "links"].join("_");
const migratedCanonicalPrefix = `'${["legacy", ":"].join("")}`;
const removedSpotifySecret = ["SPOTIFY", "CLIENT", "SECRET"].join("_");

export async function auditEventSetLegacyPaths({ files, root }) {
  const findings = [];
  const productionFiles = files.filter((filePath) => !isTestFile(filePath));

  for (const filePath of productionFiles) {
    const content = await fs.readFile(path.join(root, filePath), "utf8");
    const rules = [
      {
        allowed:
          migrationFiles.has(filePath) || migrationFixtureFiles.has(filePath),
        id: "removed-track-link-table",
        token: removedTrackLinkTable,
      },
      {
        allowed: migrationFiles.has(filePath),
        id: "migrated-canonical-prefix",
        token: migratedCanonicalPrefix,
      },
      {
        allowed: secretRedactionFiles.has(filePath),
        id: "removed-direct-spotify-secret",
        token: removedSpotifySecret,
      },
    ];

    for (const rule of rules) {
      if (rule.allowed) continue;
      findings.push(...findTokenOccurrences(filePath, content, rule));
    }
  }

  return {
    scannedProductionFiles: productionFiles.length,
    allowedMigrationFiles: [...migrationFiles].sort(),
    findings,
  };
}

function findTokenOccurrences(filePath, content, rule) {
  const findings = [];
  let offset = content.indexOf(rule.token);

  while (offset >= 0) {
    findings.push({
      file: filePath,
      line: content.slice(0, offset).split("\n").length,
      issue: rule.id,
    });
    offset = content.indexOf(rule.token, offset + rule.token.length);
  }

  return findings;
}

function isTestFile(filePath) {
  return (
    filePath.includes("/tests/") ||
    filePath.includes(".test.") ||
    /(^|\/)test_[^/]+\.py$/u.test(filePath) ||
    /_test\.py$/u.test(filePath)
  );
}
