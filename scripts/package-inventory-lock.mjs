import semver from "semver";

export function dependencyTarget(requestedName, specifier) {
  if (specifier.startsWith("npm:")) {
    const alias = splitPackageReference(specifier.slice(4));
    if (!alias?.name) {
      throw new Error(`Invalid npm alias specifier: ${specifier}`);
    }
    return {
      kind: "registry",
      name: alias.name,
      range: normalizedRegistryRange(alias.reference),
    };
  }
  if (specifier.startsWith("workspace:")) {
    const workspaceReference = specifier.slice("workspace:".length);
    const alias = workspaceAlias(workspaceReference);
    const range = alias ? alias.reference : workspaceReference;
    return {
      kind: "workspace",
      name: alias?.name ?? requestedName,
      range: normalizedWorkspaceRange(range),
    };
  }
  if (/^(?:file|link):/u.test(specifier)) {
    return { kind: "path", name: requestedName, range: null };
  }
  if (semver.validRange(specifier)) {
    return { kind: "registry", name: requestedName, range: specifier };
  }
  if (/^[a-z][a-z0-9._-]*$/iu.test(specifier)) {
    return { kind: "tag", name: requestedName, range: null };
  }
  if (
    /^(?:git\+|git:|https?:|ssh:|github:|gitlab:|bitbucket:)/iu.test(specifier)
  ) {
    return { kind: "opaque", name: requestedName, range: null };
  }
  throw new Error(`Unsupported runtime dependency specifier: ${specifier}`);
}

export function normalizedRegistryRange(reference) {
  if (!reference) return null;
  if (semver.validRange(reference)) return reference;
  if (/^[a-z][a-z0-9._-]*$/iu.test(reference)) return null;
  throw new Error(`Invalid npm alias version range: ${reference}`);
}

export function normalizedWorkspaceRange(reference) {
  if (["", "*", "^", "~"].includes(reference)) return null;
  if (!semver.validRange(reference)) {
    throw new Error(`Invalid workspace dependency range: ${reference}`);
  }
  return reference;
}

export function workspaceAlias(reference) {
  if (["", "*", "^", "~"].includes(reference)) return null;
  const parsed = splitPackageReference(reference);
  return parsed?.reference ? parsed : null;
}

export function splitPackageReference(reference) {
  if (!reference) return null;
  const separator = reference.startsWith("@")
    ? reference.indexOf("@", reference.indexOf("/") + 1)
    : reference.lastIndexOf("@");
  if (separator <= 0) return { name: reference, reference: "" };
  return {
    name: reference.slice(0, separator),
    reference: reference.slice(separator + 1),
  };
}

export function assertPnpmLockfile(lockfile) {
  if (
    !lockfile ||
    typeof lockfile !== "object" ||
    !lockfile.importers ||
    typeof lockfile.importers !== "object" ||
    !lockfile.importers["."] ||
    typeof lockfile.importers["."] !== "object" ||
    !lockfile.snapshots ||
    typeof lockfile.snapshots !== "object"
  ) {
    throw new Error(
      "Packaged pnpm lockfile is missing importers or snapshots.",
    );
  }
}

export function assertLockedDependency(
  lockfile,
  dependencyManifests,
  request,
  manifest,
) {
  const references = request.direct
    ? rootLockReferences(lockfile, request)
    : transitiveLockReferences(lockfile, dependencyManifests, request);
  if (!references.length) {
    throw new Error(
      `Packaged runtime dependency has no lock resolution: ${request.name} required by ${request.requestedBy}`,
    );
  }

  const failures = [];
  for (const reference of references) {
    try {
      assertLockReference(lockfile, request, manifest, reference);
      return { reference };
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(
    `Packaged runtime dependency does not match its lock resolution: ${request.name} required by ${request.requestedBy}; ${failures.join(" | ")}`,
  );
}

export function rootLockReferences(lockfile, request) {
  const importer = lockfile.importers["."];
  const sections = request.optional
    ? ["optionalDependencies", "dependencies"]
    : ["dependencies", "optionalDependencies"];
  for (const section of sections) {
    const entry = importer[section]?.[request.name];
    if (entry === undefined) continue;
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof entry.specifier !== "string" ||
      typeof entry.version !== "string"
    ) {
      throw new Error(
        `Packaged pnpm lockfile has invalid root resolution for ${request.name}.`,
      );
    }
    if (entry.specifier !== request.specifier) {
      throw new Error(
        `Packaged pnpm lockfile specifier mismatch for ${request.name}: ${entry.specifier} != ${request.specifier}`,
      );
    }
    return [entry.version];
  }
  return [];
}

export function transitiveLockReferences(
  lockfile,
  dependencyManifests,
  request,
) {
  const parent = dependencyManifests.get(request.fromPackagePath)?.manifest;
  if (!parent) {
    throw new Error(
      `Packaged dependency requester has no manifest: ${request.fromPackagePath}`,
    );
  }
  const candidates = lockSnapshotCandidates(lockfile, parent);
  const references = [];
  for (const [snapshotKey, snapshot] of candidates) {
    const reference =
      snapshot.dependencies?.[request.name] ??
      snapshot.optionalDependencies?.[request.name];
    if (typeof reference === "string") references.push(reference);
    if (request.kind === "peerDependency") {
      const peerReference = peerReferenceFromSnapshotKey(
        snapshotKey,
        request.name,
      );
      if (peerReference) references.push(peerReference);
    }
  }
  return [...new Set(references)];
}

export function lockSnapshotCandidates(lockfile, manifest) {
  return Object.entries(lockfile.snapshots).filter(
    ([snapshotKey, snapshot]) => {
      if (!snapshot || typeof snapshot !== "object") return false;
      if (standardSnapshotMatches(snapshotKey, manifest)) return true;
      const packageRecord = lockfile.packages?.[snapshotKey];
      return (
        packageRecord?.name === manifest.name &&
        packageRecord?.version === manifest.version
      );
    },
  );
}

export function standardSnapshotMatches(snapshotKey, manifest) {
  const normalized = String(snapshotKey).replace(/^\//u, "");
  const expected = `${manifest.name}@${manifest.version}`;
  return normalized === expected || normalized.startsWith(`${expected}(`);
}

export function peerReferenceFromSnapshotKey(snapshotKey, dependencyName) {
  const marker = `(${dependencyName}@`;
  const start = String(snapshotKey).indexOf(marker);
  if (start < 0) return null;
  const valueStart = start + marker.length;
  const end = String(snapshotKey).indexOf(")", valueStart);
  return end < 0 ? null : String(snapshotKey).slice(valueStart, end);
}

export function assertLockReference(lockfile, request, manifest, reference) {
  if (typeof reference !== "string" || !reference.trim()) {
    throw new Error(`invalid lock reference ${JSON.stringify(reference)}`);
  }
  const normalized = reference.trim();
  if (/^(?:link|workspace):/u.test(normalized)) {
    const target = dependencyTarget(request.name, request.specifier);
    if (target.kind !== "workspace" && target.kind !== "path") {
      throw new Error(`unexpected linked lock reference ${normalized}`);
    }
    return;
  }
  if (normalized.startsWith("file:")) {
    const matchingRecord = Object.entries(lockfile.packages ?? {}).find(
      ([key, record]) =>
        String(key).endsWith(`@${normalized}`) &&
        record?.version === manifest.version &&
        (!record.name || record.name === manifest.name),
    );
    if (!matchingRecord) {
      throw new Error(
        `file lock reference ${normalized} does not bind ${manifest.name}@${manifest.version}`,
      );
    }
    return;
  }

  const withoutPeers = normalized.replace(/\(.+$/u, "");
  const aliased = splitPackageReference(withoutPeers);
  const lockedName = aliased?.reference ? aliased.name : manifest.name;
  const lockedVersion = aliased?.reference || withoutPeers;
  if (lockedName !== manifest.name) {
    throw new Error(
      `lock identity ${lockedName} does not match ${manifest.name}`,
    );
  }
  if (
    !semver.valid(lockedVersion) ||
    !semver.eq(lockedVersion, manifest.version)
  ) {
    throw new Error(
      `lock version ${lockedVersion} does not match ${manifest.version}`,
    );
  }
}

export function sameRequest(left, right) {
  return (
    left.name === right.name &&
    left.requestedBy === right.requestedBy &&
    left.specifier === right.specifier
  );
}

export function compareDependencyRequests(left, right) {
  return (
    left.requestedBy.localeCompare(right.requestedBy) ||
    left.name.localeCompare(right.name) ||
    String(left.specifier).localeCompare(String(right.specifier))
  );
}

export function compareDependencyEdges(left, right) {
  return (
    compareDependencyRequests(left, right) ||
    left.packagePath.localeCompare(right.packagePath)
  );
}
