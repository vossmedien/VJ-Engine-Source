import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export async function installMacDistribution({
  appPath,
  backupName,
  backupRoot,
  copyApp,
  installedPath = "/Applications/VJ Engine.app",
  isRunning,
  randomId = () => crypto.randomUUID(),
  verifyBundle,
  verifyDistribution,
  verifyInstalledRuntime = async () => undefined,
  verifyProvenance,
  fsApi = fs,
}) {
  if (await isRunning()) {
    throw new Error("VJ Engine is running. Quit it before installation.");
  }

  const stagingPath = path.join(
    path.dirname(installedPath),
    `.VJ Engine.install-${randomId()}.app`,
  );
  const previousPath = path.join(
    path.dirname(installedPath),
    `.VJ Engine.previous-${randomId()}.app`,
  );
  const backupPath = path.join(backupRoot, backupName);
  const hadPreviousInstallation = await exists(fsApi, installedPath);
  let previousMoved = false;
  let preservedBackupPath = null;

  await fsApi.mkdir(backupRoot, { recursive: true });
  try {
    if (hadPreviousInstallation) {
      await copyApp(installedPath, backupPath);
      await verifyBundle(backupPath);
      preservedBackupPath = backupPath;
    }

    await copyApp(appPath, stagingPath);
    await verifyDistribution(stagingPath);
    await verifyProvenance(stagingPath);

    if (hadPreviousInstallation) {
      await fsApi.rename(installedPath, previousPath);
      previousMoved = true;
    }

    try {
      await fsApi.rename(stagingPath, installedPath);
      await verifyDistribution(installedPath);
      await verifyProvenance(installedPath);
      await verifyInstalledRuntime(installedPath);
    } catch (error) {
      if (await exists(fsApi, installedPath)) {
        await fsApi.rm(installedPath, { force: true, recursive: true });
      }
      if (previousMoved && (await exists(fsApi, previousPath))) {
        await fsApi.rename(previousPath, installedPath);
        previousMoved = false;
      }
      throw error;
    }

    if (previousMoved) {
      await fsApi.rm(previousPath, { force: true, recursive: true });
      previousMoved = false;
    }

    return { backupPath: preservedBackupPath, installedPath };
  } finally {
    await fsApi.rm(stagingPath, { force: true, recursive: true });
    if (previousMoved && (await exists(fsApi, previousPath))) {
      if (!(await exists(fsApi, installedPath))) {
        await fsApi.rename(previousPath, installedPath);
      }
    }
  }
}

async function exists(fsApi, target) {
  try {
    await fsApi.access(target);
    return true;
  } catch {
    return false;
  }
}
