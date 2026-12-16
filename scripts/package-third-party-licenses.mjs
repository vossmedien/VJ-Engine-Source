import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const requiredLicenses = [
  {
    license: "ISC",
    name: "strict-event-emitter-types",
    source: path.join(
      scriptDirectory,
      "licenses",
      "strict-event-emitter-types-2.0.0-ISC.txt",
    ),
    version: "2.0.0",
  },
];

/**
 * Materialize declared upstream license text absent from an npm tarball.
 * The manifest check keeps the notice bound to the exact published package.
 */
export async function materializeRequiredDependencyLicenses(
  stageRoot,
  { fsApi = fs } = {},
) {
  for (const required of requiredLicenses) {
    const packageRoot = path.join(stageRoot, "node_modules", required.name);
    const manifestPath = path.join(packageRoot, "package.json");
    const manifest = JSON.parse(await fsApi.readFile(manifestPath, "utf8"));
    if (
      manifest.name !== required.name ||
      manifest.version !== required.version ||
      manifest.license !== required.license
    ) {
      throw new Error(
        `Refusing to materialize license for unexpected dependency: ${manifestPath}`,
      );
    }
    await fsApi.copyFile(required.source, path.join(packageRoot, "LICENSE"));
  }
}
