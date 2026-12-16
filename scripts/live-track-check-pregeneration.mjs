export function summarizePregeneration(pregeneration, songContextCount) {
  const run = pregeneration?.run ?? null;
  const aiRequested = Boolean(pregeneration?.includeAi);
  const requestedMaxTracks = pregeneration?.requestedMaxTracks ?? 0;
  const expectedTasks = Math.min(requestedMaxTracks, songContextCount);
  const tasks = Array.isArray(run?.tasks) ? run.tasks : [];
  const status = String(run?.status ?? "");
  const expectedTaskSlice = tasks.slice(0, expectedTasks);
  const successfulSourcesReady =
    expectedTasks > 0 && expectedTaskSlice.every(taskHasSuccessfulSource);
  const aiTasksReady =
    !aiRequested ||
    (expectedTasks > 0 &&
      expectedTaskSlice.every(
        (task) =>
          Array.isArray(task.eventAssetIds) &&
          task.eventAssetIds.length > 0 &&
          Array.isArray(task.eventJobIds) &&
          task.eventJobIds.length > 0 &&
          task.eventStatus === "completed",
      ));

  return {
    aiRequested,
    aiTasksReady,
    assetDuplicateCount: duplicatePregenerationAssetIds(tasks).length,
    duplicateAssetIds: duplicatePregenerationAssetIds(tasks),
    expectedTasks,
    status,
    statusOk: pregeneration?.cancelledAfterTimeout
      ? successfulSourcesReady
      : ["running", "completed"].includes(status),
    taskCount: tasks.length,
    tasksReady: expectedTasks > 0 && tasks.length >= expectedTasks,
    taskStatuses: tasks.map((task) => ({
      curatorSummary: summarizeCuratorChild(task.curatorSummary),
      curatorAssetCount: Array.isArray(task.curatorAssetIds)
        ? task.curatorAssetIds.length
        : null,
      curatorStatus: task.curatorStatus ?? null,
      eventAssetCount: Array.isArray(task.eventAssetIds)
        ? task.eventAssetIds.length
        : null,
      eventJobCount: Array.isArray(task.eventJobIds)
        ? task.eventJobIds.length
        : null,
      eventStatus: task.eventStatus ?? null,
      source: task.trackContext?.source ?? null,
      title: task.trackContext?.title ?? null,
      trackId: task.trackContext?.trackId ?? null,
    })),
  };
}

export function pregenerationHasUniqueAssets(pregeneration) {
  const tasks = Array.isArray(pregeneration?.run?.tasks)
    ? pregeneration.run.tasks
    : [];

  return duplicatePregenerationAssetIds(tasks).length === 0;
}

function taskHasSuccessfulSource(task) {
  return task.curatorStatus === "completed" || task.eventStatus === "completed";
}

export function pregenerationCoversTrackSource(pregeneration, source) {
  return pregenerationSourceCount(pregeneration, source) > 0;
}

export function pregenerationSourceCount(pregeneration, source) {
  const tasks = Array.isArray(pregeneration?.run?.tasks)
    ? pregeneration.run.tasks
    : [];

  return tasks.filter((task) => task.trackContext?.source === source).length;
}

export function pregenerationSourceCountChecks(pregeneration, requirements) {
  return Object.fromEntries(
    requirements.map(({ count, source }) => [
      `pregenerationSourceCount_${source}_${count}`,
      pregenerationSourceCount(pregeneration, source) >= count,
    ]),
  );
}

function summarizeCuratorChild(summary) {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return null;
  }

  return {
    downloadsAttempted: numberOrNull(summary.downloads_attempted),
    readyAssets: numberOrNull(summary.ready_assets),
    readyAssetIds: Array.isArray(summary.ready_asset_ids)
      ? summary.ready_asset_ids.length
      : null,
    selectedCandidates: numberOrNull(summary.candidates_selected),
    statusCounts:
      summary.candidate_status_counts &&
      typeof summary.candidate_status_counts === "object"
        ? summary.candidate_status_counts
        : null,
  };
}

function numberOrNull(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function duplicatePregenerationAssetIds(tasks) {
  const counts = new Map();

  for (const task of tasks) {
    for (const assetId of [
      ...(Array.isArray(task.curatorAssetIds) ? task.curatorAssetIds : []),
      ...(Array.isArray(task.eventAssetIds) ? task.eventAssetIds : []),
    ]) {
      const clean = String(assetId ?? "").trim();

      if (clean) {
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
  }

  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([assetId]) => assetId);
}
