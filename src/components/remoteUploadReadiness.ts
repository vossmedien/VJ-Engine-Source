export function readyUploadFileIds(
  session: UploadSessionStatus | null,
): Set<string> {
  return new Set(
    (session?.files ?? [])
      .filter((file) => file.status === "ready")
      .map((file) => file.id),
  );
}

export function uploadReadyFilesToNotify(
  session: UploadSessionStatus | null,
  observedIds: Set<string>,
): UploadFileStatus[] {
  if (!session) {
    return [];
  }

  const readyFiles: UploadFileStatus[] = [];

  for (const file of session.files) {
    if (file.status !== "ready" || observedIds.has(file.id)) {
      continue;
    }

    observedIds.add(file.id);
    readyFiles.push(file);
  }

  return readyFiles;
}
