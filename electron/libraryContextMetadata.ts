export type LibraryClipContextMetadata = {
  bpm?: number;
  contextText?: string;
};

export function libraryClipContextMetadata(
  rawMetadata: string | null,
): LibraryClipContextMetadata {
  if (!rawMetadata) {
    return {};
  }

  try {
    const metadata = JSON.parse(rawMetadata) as unknown;
    const text = collectContextStrings(metadata).join(" ");
    const contextText = normalizeContextText(text);
    return {
      bpm: findBpm(metadata),
      ...(contextText ? { contextText } : {}),
    };
  } catch {
    return {};
  }
}

export function collectTrackLabels(value: unknown): string[] {
  if (Array.isArray(value)) {
    return uniqueTrackLabels(value.flatMap(collectTrackLabels));
  }

  if (!value || typeof value !== "object") {
    return [];
  }

  const record = value as Record<string, unknown>;
  const ownLabel = trackLabelFromRecord(record);
  const nestedLabels = Object.values(record).flatMap(collectTrackLabels);

  return uniqueTrackLabels([...(ownLabel ? [ownLabel] : []), ...nestedLabels]);
}

function trackLabelFromRecord(record: Record<string, unknown>): string {
  const title = cleanTrackLabel(record.title);
  const artist = cleanTrackLabel(record.artist);

  if (!title || !artist) {
    return "";
  }

  return `${artist} - ${title}`;
}

function cleanTrackLabel(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/gu, " ").trim().slice(0, 120);
}

function uniqueTrackLabels(labels: string[]): string[] {
  return [...new Set(labels.filter(Boolean))].slice(0, 8);
}

function collectContextStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap(collectContextStrings);
  }

  if (!value || typeof value !== "object") {
    return [];
  }

  const record = value as Record<string, unknown>;
  return contextKeys(record).flatMap((key) =>
    collectContextStrings(record[key]),
  );
}

function contextKeys(record: Record<string, unknown>): string[] {
  return [
    "title",
    "prompt",
    "preset_id",
    "preset_label",
    "track_context",
    "artist",
    "genre",
    "contextSummary",
    "lyricsSummary",
    "contextSource",
    "metadata",
    "provider",
  ].filter((key) => key in record);
}

function findBpm(value: unknown): number | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const direct = bpmFromUnknown(record.bpm ?? record.tempo);

  if (direct) {
    return direct;
  }

  for (const nested of Object.values(record)) {
    const nestedBpm = findBpm(nested);

    if (nestedBpm) {
      return nestedBpm;
    }
  }

  return undefined;
}

function bpmFromUnknown(value: unknown): number | undefined {
  const numberValue =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.match(/\b(\d{2,3}(?:\.\d)?)\b/u)?.[1])
        : Number.NaN;

  return Number.isFinite(numberValue) && numberValue >= 40 && numberValue <= 240
    ? Math.round(numberValue)
    : undefined;
}

function normalizeContextText(value: string): string {
  return value.replace(/\s+/gu, " ").trim().slice(0, 1000);
}
