import { runReleaseNode } from "./run-command.mjs";

await runReleaseNode(["scripts/package-macos.mjs"]);
await runReleaseNode(["scripts/smoke-release.mjs"]);
await runReleaseNode(["scripts/notarize-macos.mjs", "--install"]);
