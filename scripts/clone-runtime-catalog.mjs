#!/usr/bin/env node
import path from "node:path";
import { cloneRuntimeCatalog } from "./runtime-catalog-clone.mjs";
import { writePrivateJsonFile } from "./network-smoke-helpers.mjs";

const options = parseArgs(process.argv.slice(2));
let report;

try {
  report = await cloneRuntimeCatalog(options);
  await writePrivateJsonFile(options.reportJson, report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report = {
    ok: false,
    error: safeCloneError(error),
  };
  await writePrivateJsonFile(options.reportJson, report);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
}

function parseArgs(argv) {
  const parsed = {
    maxPhysicalGrowthMb: 512,
    reportJson: path.resolve(
      "outputs/smokes/runtime-catalog-clone.report.json",
    ),
    sourceRoot: "",
    targetRoot: "",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key.startsWith("--") || !value || value.startsWith("--")) {
      throw new Error("runtime-clone-invalid-argument");
    }
    if (key === "--source") parsed.sourceRoot = path.resolve(value);
    else if (key === "--target") parsed.targetRoot = path.resolve(value);
    else if (key === "--report-json") parsed.reportJson = path.resolve(value);
    else if (key === "--max-physical-growth-mb") {
      parsed.maxPhysicalGrowthMb = Math.max(1, Number(value) || 512);
    } else throw new Error("runtime-clone-unknown-argument");
    index += 1;
  }

  if (!parsed.sourceRoot || !parsed.targetRoot) {
    throw new Error("runtime-clone-source-and-target-required");
  }
  return parsed;
}

function safeCloneError(error) {
  const message = String(error?.message ?? error ?? "");
  const match = message.match(/runtime-clone-[a-z-]+/);
  return match?.[0] ?? "runtime-clone-failed";
}
