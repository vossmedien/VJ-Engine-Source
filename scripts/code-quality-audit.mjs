import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { auditEventSetArchitecture } from "./event-set-architecture-audit.mjs";
import { auditEventSetLegacyPaths } from "./event-set-legacy-audit.mjs";
import { root } from "./run-command.mjs";

const sourceRoots = ["electron", "native", "scripts", "src", "worker"];
const sourceExtensions = new Set([
  ".css",
  ".mjs",
  ".py",
  ".swift",
  ".ts",
  ".tsx",
]);
const sizePolicy = JSON.parse(
  await readWorkspaceFile("config/quality-size-baseline.json"),
);
const secretPatterns = [
  {
    id: "private-key",
    pattern: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/u,
  },
  { id: "aws-access-key", pattern: /AKIA[0-9A-Z]{16}/u },
  { id: "google-api-key", pattern: /AIza[0-9A-Za-z_-]{35}/u },
  { id: "github-token", pattern: /gh[pousr]_[A-Za-z0-9]{30,}/u },
  { id: "openai-api-key", pattern: /sk-[A-Za-z0-9_-]{32,}/u },
];

const sourceFiles = (
  await Promise.all(sourceRoots.map((entry) => collectFiles(entry)))
)
  .flat()
  .filter((filePath) => sourceExtensions.has(path.extname(filePath)))
  .sort();
const sourceSize = await auditSourceSize(sourceFiles);
const featureArchitecture = await auditEventSetArchitecture({
  files: sourceFiles,
  root,
});
const legacyPaths = await auditEventSetLegacyPaths({
  files: sourceFiles,
  root,
});
const i18n = await auditI18n();
const secretFiles = [
  ...sourceFiles,
  ...(await collectFiles("docs")),
  ".env.example",
  ".gitignore",
  "README.md",
  "package.json",
].filter((value, index, values) => values.indexOf(value) === index);
const secrets = await auditSecrets(secretFiles);
const ok =
  sourceSize.violations.length === 0 &&
  featureArchitecture.findings.length === 0 &&
  legacyPaths.findings.length === 0 &&
  i18n.mismatches.length === 0 &&
  secrets.findings.length === 0;

console.log(
  JSON.stringify(
    {
      ok,
      sourceSize,
      featureArchitecture,
      legacyPaths,
      i18n,
      secrets,
    },
    null,
    2,
  ),
);

if (!ok) {
  process.exitCode = 1;
}

async function collectFiles(relativeRoot) {
  const absoluteRoot = path.join(root, relativeRoot);
  let entries = [];

  try {
    entries = await fs.readdir(absoluteRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOTDIR") {
      return [relativeRoot];
    }

    if (error?.code === "ENOENT") {
      return [];
    }

    throw error;
  }

  const files = [];

  for (const entry of entries) {
    if (
      entry.name === "__pycache__" ||
      entry.name === "node_modules" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }

    const relativePath = path.join(relativeRoot, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await collectFiles(relativePath)));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }

  return files;
}

async function auditSourceSize(files) {
  const measurements = await Promise.all(
    files.map(async (filePath) => {
      const content = await readWorkspaceFile(filePath);
      const limit = sourceLineLimit(filePath);
      const legacyLimit = Number(sizePolicy.legacyLimits?.[filePath] ?? 0);
      return {
        file: filePath,
        lines: countLines(content),
        limit,
        allowedLimit: Math.max(limit, legacyLimit),
        legacy: legacyLimit > limit,
      };
    }),
  );
  const sorted = measurements.sort((left, right) => right.lines - left.lines);

  return {
    fileCount: files.length,
    productionLineLimit: sizePolicy.productionLineLimit,
    testLineLimit: sizePolicy.testLineLimit,
    maxFile: sorted[0] ?? null,
    legacyFiles: sorted.filter(
      (entry) => entry.legacy && entry.lines > entry.limit,
    ),
    violations: sorted.filter((entry) => entry.lines > entry.allowedLimit),
  };
}

function isTestFile(filePath) {
  return (
    filePath.includes("/tests/") ||
    filePath.includes(".test.") ||
    /(^|\/)test_[^/]+\.py$/u.test(filePath) ||
    /_test\.py$/u.test(filePath)
  );
}

function sourceLineLimit(filePath) {
  const testFile = isTestFile(filePath);
  return Number(
    testFile ? sizePolicy.testLineLimit : sizePolicy.productionLineLimit,
  );
}

async function auditI18n() {
  const pairs = [
    {
      left: ["src/i18n/deCore.ts", "deCore"],
      right: ["src/i18n/enCore.ts", "enCore"],
      scope: "messages-core",
    },
    {
      left: ["src/i18n/deOperations.ts", "deOperations"],
      right: ["src/i18n/enOperations.ts", "enOperations"],
      scope: "messages-operations",
    },
    {
      left: ["src/i18n/deOperationsRun.ts", "deOperationsRun"],
      right: ["src/i18n/enOperationsRun.ts", "enOperationsRun"],
      scope: "messages-automation",
    },
    {
      left: ["src/i18n/runtimeText/de.ts", "runtimeTextDe"],
      right: ["src/i18n/runtimeText/en.ts", "runtimeTextEn"],
      scope: "runtimeText",
    },
  ];
  const results = [];
  const mismatches = [];

  for (const pair of pairs) {
    const leftValues = await exportedObjectValues(...pair.left);
    const rightValues = await exportedObjectValues(...pair.right);
    const leftKeys = [...leftValues.keys()].sort();
    const rightKeys = [...rightValues.keys()].sort();
    const missingLeft = rightKeys.filter((key) => !leftValues.has(key));
    const missingRight = leftKeys.filter((key) => !rightValues.has(key));
    const placeholderMismatches = leftKeys
      .filter((key) => rightValues.has(key))
      .flatMap((key) => {
        const left = placeholders(leftValues.get(key));
        const right = placeholders(rightValues.get(key));
        return arraysEqual(left, right) ? [] : [{ key, left, right }];
      });

    results.push({
      scope: pair.scope,
      keyCount: leftKeys.length,
      missingLeft,
      missingRight,
      placeholderMismatches,
    });
    mismatches.push(
      ...missingLeft.map((key) => ({
        scope: pair.scope,
        key,
        issue: "missing-left",
      })),
      ...missingRight.map((key) => ({
        scope: pair.scope,
        key,
        issue: "missing-right",
      })),
      ...placeholderMismatches.map((entry) => ({
        scope: pair.scope,
        ...entry,
        issue: "placeholder-mismatch",
      })),
    );
  }

  return { pairs: results, mismatches };
}

async function exportedObjectValues(filePath, exportName) {
  const content = await readWorkspaceFile(filePath);
  const source = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  let initializer = null;

  source.forEachChild((node) => {
    if (!ts.isVariableStatement(node)) {
      return;
    }

    for (const declaration of node.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === exportName
      ) {
        initializer = unwrapExpression(declaration.initializer);
      }
    }
  });

  if (!initializer || !ts.isObjectLiteralExpression(initializer)) {
    throw new Error(
      `Could not find exported object ${exportName} in ${filePath}`,
    );
  }

  const values = new Map();
  collectObjectValues(initializer, "", values);
  return values;
}

function collectObjectValues(object, prefix, values) {
  for (const property of object.properties) {
    if (
      !ts.isPropertyAssignment(property) &&
      !ts.isShorthandPropertyAssignment(property)
    ) {
      continue;
    }

    const name = propertyName(property.name);

    if (!name) {
      continue;
    }

    const key = prefix ? `${prefix}.${name}` : name;
    const initializer = ts.isPropertyAssignment(property)
      ? unwrapExpression(property.initializer)
      : null;

    if (initializer && ts.isObjectLiteralExpression(initializer)) {
      collectObjectValues(initializer, key, values);
    } else {
      values.set(key, literalText(initializer));
    }
  }
}

function unwrapExpression(expression) {
  let current = expression;

  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current))
  ) {
    current = current.expression;
  }

  return current;
}

function propertyName(name) {
  return ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
    ? name.text
    : null;
}

function literalText(expression) {
  if (
    expression &&
    (ts.isStringLiteral(expression) ||
      ts.isNoSubstitutionTemplateLiteral(expression))
  ) {
    return expression.text;
  }

  if (
    expression &&
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = literalText(unwrapExpression(expression.left));
    const right = literalText(unwrapExpression(expression.right));
    return left === null || right === null ? null : left + right;
  }

  return null;
}

async function auditSecrets(files) {
  const findings = [];

  for (const filePath of files.sort()) {
    const content = await readWorkspaceFile(filePath);

    for (const secretPattern of secretPatterns) {
      if (secretPattern.pattern.test(content)) {
        findings.push({ file: filePath, pattern: secretPattern.id });
      }
    }
  }

  return {
    fileCount: files.length,
    patternCount: secretPatterns.length,
    findings,
  };
}

function placeholders(value) {
  return typeof value === "string"
    ? [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/gu)]
        .map((match) => match[1])
        .sort()
    : [];
}

function arraysEqual(left, right) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function countLines(content) {
  if (!content) {
    return 0;
  }

  const count = content.split(/\r?\n/u).length;
  return content.endsWith("\n") ? count - 1 : count;
}

function readWorkspaceFile(filePath) {
  return fs.readFile(path.join(root, filePath), "utf8");
}
