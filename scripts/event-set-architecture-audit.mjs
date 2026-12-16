import fs from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";

const requiredLayers = [
  "contracts",
  "domain",
  "application",
  "infrastructure",
  "ui",
];

export async function auditEventSetArchitecture({ files, root }) {
  const policy = JSON.parse(
    await fs.readFile(
      path.join(root, "config/event-set-architecture.json"),
      "utf8",
    ),
  );
  const policyFindings = validatePolicy(policy, files);
  const assignments = layerAssignments(policy);
  const discovered = files.filter(isFeatureFile);
  const featureFiles = [...new Set([...discovered, ...assignments.keys()])]
    .filter((filePath) => files.includes(filePath))
    .sort();
  const functionFindings = await auditFunctions(featureFiles, root);
  const boundaryFindings = await auditBoundaries({
    assignments,
    featureFiles,
    root,
  });

  return {
    architectureVersion: policy.version,
    layerOrder: policy.layerOrder,
    layerCounts: Object.fromEntries(
      requiredLayers.map((layer) => [
        layer,
        [...assignments.values()].filter((value) => value === layer).length,
      ]),
    ),
    fileCount: featureFiles.length,
    maximumFunctionLines: 80,
    maximumComplexity: 12,
    findings: [...policyFindings, ...functionFindings, ...boundaryFindings],
  };
}

function validatePolicy(policy, files) {
  const findings = [];
  if (
    policy.version !== 1 ||
    JSON.stringify(policy.layerOrder) !== JSON.stringify(requiredLayers)
  ) {
    findings.push({ rule: "invalid-layer-policy" });
  }
  const entries = requiredLayers.flatMap((layer) =>
    (policy.layers?.[layer] ?? []).map((file) => ({ file, layer })),
  );
  for (const entry of entries) {
    if (!files.includes(entry.file)) {
      findings.push({ ...entry, rule: "architecture-file-missing" });
    }
    if (
      entries.filter((candidate) => candidate.file === entry.file).length > 1
    ) {
      findings.push({ ...entry, rule: "architecture-file-duplicated" });
    }
  }
  for (const file of files.filter(isFeatureFile)) {
    if (!entries.some((entry) => entry.file === file)) {
      findings.push({ file, rule: "architecture-layer-unassigned" });
    }
  }
  return uniqueFindings(findings);
}

function layerAssignments(policy) {
  const assignments = new Map();
  for (const layer of requiredLayers) {
    for (const file of policy.layers?.[layer] ?? [])
      assignments.set(file, layer);
  }
  return assignments;
}

async function auditFunctions(featureFiles, root) {
  if (!featureFiles.length) return [];
  const eslint = new ESLint({
    overrideConfig: {
      rules: {
        complexity: ["error", 12],
        "max-lines-per-function": [
          "error",
          { max: 80, skipBlankLines: true, skipComments: true, IIFEs: true },
        ],
      },
    },
  });
  const results = await eslint.lintFiles(
    featureFiles.map((filePath) => path.join(root, filePath)),
  );
  return results.flatMap((result) =>
    result.messages
      .filter((message) =>
        ["complexity", "max-lines-per-function"].includes(message.ruleId),
      )
      .map((message) => ({
        file: path.relative(root, result.filePath),
        line: message.line,
        rule: message.ruleId,
        message: message.message,
      })),
  );
}

async function auditBoundaries({ assignments, featureFiles, root }) {
  const findings = [];
  for (const filePath of featureFiles) {
    const content = await fs.readFile(path.join(root, filePath), "utf8");
    const imports = sourceImports(filePath, content);
    const sourceLayer = assignments.get(filePath);
    for (const dependency of imports) {
      const target = resolveFeatureDependency(
        filePath,
        dependency,
        assignments,
      );
      const targetLayer = target ? assignments.get(target) : undefined;
      if (isOutwardDependency(sourceLayer, targetLayer)) {
        findings.push({
          file: filePath,
          rule: "outward-layer-import",
          sourceLayer,
          dependency,
          targetLayer,
        });
      }
      if (importsPlatform(sourceLayer, dependency)) {
        findings.push({
          file: filePath,
          rule: "platform-import-in-core-layer",
          sourceLayer,
          dependency,
        });
      }
      if (sourceLayer === "contracts" && !target && dependency !== "zod") {
        findings.push({
          file: filePath,
          rule: "contract-external-import",
          dependency,
        });
      }
    }
  }
  return findings;
}

function sourceImports(filePath, content) {
  const source = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const imports = [];
  source.forEachChild((node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push(node.moduleSpecifier.text);
    }
  });
  return imports;
}

function resolveFeatureDependency(filePath, dependency, assignments) {
  if (!dependency.startsWith(".")) return null;
  const base = path.normalize(path.join(path.dirname(filePath), dependency));
  return [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(
    (candidate) => assignments.has(candidate),
  );
}

function isOutwardDependency(sourceLayer, targetLayer) {
  if (!sourceLayer || !targetLayer) return false;
  return (
    requiredLayers.indexOf(targetLayer) > requiredLayers.indexOf(sourceLayer)
  );
}

function importsPlatform(layer, dependency) {
  return (
    ["contracts", "domain", "application"].includes(layer) &&
    (/^(?:electron|node:)/u.test(dependency) || dependency.includes("sqlite"))
  );
}

function isFeatureFile(filePath) {
  return (
    /\.(?:ts|tsx)$/u.test(filePath) &&
    /(?:eventset|tracksource)/iu.test(path.basename(filePath)) &&
    !isTestFile(filePath) &&
    !filePath.endsWith("Fixture.ts")
  );
}

function isTestFile(filePath) {
  return filePath.includes(".test.") || filePath.includes("/tests/");
}

function uniqueFindings(findings) {
  return findings.filter(
    (finding, index) =>
      findings.findIndex(
        (candidate) => JSON.stringify(candidate) === JSON.stringify(finding),
      ) === index,
  );
}
