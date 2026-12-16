import path from "node:path";
import { fileURLToPath } from "node:url";

export const minimumReleaseNodeVersion = "24.15.0";

export function assertReleaseNodeVersion(
  actualVersion = process.versions.node,
  minimumVersion = minimumReleaseNodeVersion,
) {
  const actual = parsedVersion(actualVersion);
  const minimum = parsedVersion(minimumVersion);
  const requiredMajor = minimum?.numeric[0] ?? "24";
  if (
    !actual ||
    !minimum ||
    actual.numeric[0] !== requiredMajor ||
    !versionAtLeast(actualVersion, minimumVersion)
  ) {
    throw new Error(
      `VJ Engine release tooling requires Node.js ${requiredMajor}.x >=${minimumVersion}; current Node.js is ${actualVersion}.`,
    );
  }
  return { actualVersion, minimumVersion, ok: true, requiredMajor };
}

function versionAtLeast(actualVersion, minimumVersion) {
  const actual = parsedVersion(actualVersion);
  const minimum = parsedVersion(minimumVersion);
  if (!actual || !minimum) return false;
  for (let index = 0; index < 3; index += 1) {
    const comparison = compareNumericIdentifier(
      actual.numeric[index],
      minimum.numeric[index],
    );
    if (comparison > 0) return true;
    if (comparison < 0) return false;
  }
  return comparePrerelease(actual.prerelease, minimum.prerelease) >= 0;
}

function parsedVersion(value) {
  const match = String(value)
    .trim()
    .match(
      /^v?([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([0-9A-Za-z.-]*))?(?:\+([0-9A-Za-z.-]*))?$/u,
    );
  if (!match) return null;
  const numeric = match.slice(1, 4);
  if (!numeric.every(validNumericIdentifier)) return null;
  const prerelease = parsedIdentifiers(match[4], {
    rejectLeadingZeroNumeric: true,
  });
  const build = parsedIdentifiers(match[5]);
  if (prerelease === null || build === null) return null;
  return {
    numeric,
    prerelease,
  };
}

function parsedIdentifiers(value, { rejectLeadingZeroNumeric = false } = {}) {
  if (value === undefined) return [];
  const identifiers = value.split(".");
  if (
    identifiers.some(
      (identifier) =>
        !identifier ||
        !/^[0-9A-Za-z-]+$/u.test(identifier) ||
        (rejectLeadingZeroNumeric &&
          /^\d+$/u.test(identifier) &&
          !validNumericIdentifier(identifier)),
    )
  ) {
    return null;
  }
  return identifiers;
}

function validNumericIdentifier(value) {
  return value === "0" || !value.startsWith("0");
}

function compareNumericIdentifier(actual, minimum) {
  if (actual.length !== minimum.length) {
    return actual.length > minimum.length ? 1 : -1;
  }
  if (actual === minimum) return 0;
  return actual > minimum ? 1 : -1;
}

function comparePrerelease(actual, minimum) {
  if (!actual.length && !minimum.length) return 0;
  if (!actual.length) return 1;
  if (!minimum.length) return -1;

  const length = Math.max(actual.length, minimum.length);
  for (let index = 0; index < length; index += 1) {
    const actualPart = actual[index];
    const minimumPart = minimum[index];
    if (actualPart === undefined) return -1;
    if (minimumPart === undefined) return 1;
    if (actualPart === minimumPart) continue;
    const actualNumeric = /^\d+$/u.test(actualPart);
    const minimumNumeric = /^\d+$/u.test(minimumPart);
    if (actualNumeric && minimumNumeric) {
      return compareNumericIdentifier(actualPart, minimumPart);
    }
    if (actualNumeric !== minimumNumeric) return actualNumeric ? -1 : 1;
    return actualPart > minimumPart ? 1 : -1;
  }
  return 0;
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(assertReleaseNodeVersion(), null, 2));
}
