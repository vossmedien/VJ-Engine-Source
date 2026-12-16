const forbiddenDirectoryPattern =
  /(^|\/)(?:__tests?__|tests?|fixtures?|__fixtures__|\.pytest_cache|__pycache__)(\/|$)/iu;
const forbiddenTokenPattern =
  /(?:^|[._-])(?:tests?|specs?|fixtures?|testutils?)(?:[._-]|$)/iu;
const forbiddenCamelCasePattern =
  /(?:Test(?:s|Helper|Helpers|Fixture|Fixtures|Utils)|Fixture|Fixtures)(?=[._-]|$)/u;
const forbiddenArtifactPattern = /(?:\.map|\.pyc|\.[cm]?tsx?)$/iu;

export const productionPackageIgnorePatterns = [
  forbiddenDirectoryPattern,
  forbiddenTokenPattern,
  forbiddenCamelCasePattern,
  forbiddenArtifactPattern,
];

export function isForbiddenRuntimeEntry(entry) {
  const normalized = String(entry).replaceAll("\\", "/");
  return productionPackageIgnorePatterns.some((pattern) =>
    pattern.test(normalized),
  );
}
