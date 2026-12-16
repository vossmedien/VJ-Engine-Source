import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const minimumElectronVersion = "43.0.0";
const minimumNodeVersion = "24.15.0";

export { DatabaseSync };
export type { SQLInputValue };

export const sqliteRuntimePolicy = Object.freeze({
  minimumElectronVersion,
  minimumNodeVersion,
  provider: "node:sqlite",
  stability: "release-candidate",
  warningPolicy: "none-required",
});

export function sqliteRuntimeSupport(
  versions: { electron?: string; node?: string } = process.versions,
): { ok: boolean; reasons: string[] } {
  const reasons = [];

  if (!versionAtLeast(versions.node, minimumNodeVersion)) {
    reasons.push(`node<${minimumNodeVersion}`);
  }
  if (
    versions.electron &&
    !versionAtLeast(versions.electron, minimumElectronVersion)
  ) {
    reasons.push(`electron<${minimumElectronVersion}`);
  }

  return { ok: reasons.length === 0, reasons };
}

const productionRuntime = sqliteRuntimeSupport();
if (process.versions.electron && !productionRuntime.ok) {
  throw new Error(
    `unsupported_sqlite_runtime:${productionRuntime.reasons.join(",")}`,
  );
}

function versionAtLeast(value: string | undefined, minimum: string): boolean {
  const currentParts = versionParts(value);
  const minimumParts = versionParts(minimum);
  if (!currentParts || !minimumParts) {
    return false;
  }

  for (let index = 0; index < minimumParts.length; index += 1) {
    const current = currentParts[index] ?? 0;
    const required = minimumParts[index] ?? 0;
    if (current !== required) {
      return current > required;
    }
  }
  return true;
}

function versionParts(value: string | undefined): number[] | null {
  if (!value) {
    return null;
  }
  const match = value.match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return match ? match.slice(1).map(Number) : null;
}
