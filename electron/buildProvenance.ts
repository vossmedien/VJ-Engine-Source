import fs from "node:fs";
import path from "node:path";

export type BuildProvenance = {
  buildId: string;
  builtAt: string | null;
  channel: string;
  commitSha: string;
  dirty: boolean;
  product: string;
  schemaVersion: 1;
  version: string;
};

export function readBuildProvenance(options: {
  appVersion: string;
  isPackaged?: boolean;
  resourcesPath?: string;
  configuredPath?: string;
}): BuildProvenance {
  const resourceProvenancePath = options.resourcesPath
    ? path.join(options.resourcesPath, "build-provenance.json")
    : null;
  const candidates = (
    options.isPackaged
      ? [resourceProvenancePath]
      : [
          options.configuredPath,
          resourceProvenancePath,
          path.resolve(__dirname, "../build-provenance.json"),
        ]
  ).filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (hasBuildProvenanceShape(parsed)) return parsed;
    } catch {
      // Development and unpackaged runs use the explicit fallback below.
    }
  }

  return {
    buildId: `${options.appVersion}-unknown-development`,
    builtAt: null,
    channel: "development",
    commitSha: "unknown",
    dirty: true,
    product: "vj-engine",
    schemaVersion: 1,
    version: options.appVersion,
  };
}

function hasBuildProvenanceShape(value: unknown): value is BuildProvenance {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.schemaVersion === 1 &&
    typeof record.buildId === "string" &&
    typeof record.channel === "string" &&
    typeof record.commitSha === "string" &&
    typeof record.dirty === "boolean" &&
    typeof record.product === "string" &&
    typeof record.version === "string" &&
    (typeof record.builtAt === "string" || record.builtAt === null)
  );
}
