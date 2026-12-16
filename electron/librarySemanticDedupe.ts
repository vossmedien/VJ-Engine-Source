export type LibrarySemanticRow = {
  id: string;
  title: string;
  provider_id: string;
  duration_seconds: number;
  score: number;
  quality_score: number;
  updated_at: string | null;
  metadata_json?: string | null;
};

export type LibrarySemanticDedupeResult<T extends LibrarySemanticRow> = {
  duplicateCount: number;
  rows: T[];
};

export function dedupeSemanticLibraryRows<T extends LibrarySemanticRow>(
  rows: T[],
): LibrarySemanticDedupeResult<T> {
  const bestByFingerprint = new Map<string, T>();
  let duplicateCount = 0;

  for (const row of rows) {
    const fingerprint = semanticLibraryFingerprint(row) ?? `asset:${row.id}`;
    const existing = bestByFingerprint.get(fingerprint);

    if (!existing) {
      bestByFingerprint.set(fingerprint, row);
      continue;
    }

    duplicateCount += 1;

    if (rowIsBetterCandidate(row, existing)) {
      bestByFingerprint.set(fingerprint, row);
    }
  }

  const selectedIds = new Set(
    [...bestByFingerprint.values()].map((row) => row.id),
  );

  return {
    duplicateCount,
    rows: rows.filter((row) => selectedIds.has(row.id)),
  };
}

function semanticLibraryFingerprint(row: LibrarySemanticRow): string | null {
  const providerId = row.provider_id.trim().toLowerCase();
  const provider = normalizedToken(row.provider_id || "provider");
  const title = normalizedLibraryTitle(row.title);

  if (title.length < 12) {
    return null;
  }

  if (providerId === "ai-google") {
    return `${provider}:prompt:${title}`;
  }

  const stockSeries = stockSeriesFingerprint(row, providerId);

  if (stockSeries) {
    return `${provider}:series:${stockSeries}`;
  }

  const source = providerSourceFingerprint(row.metadata_json);

  if (source) {
    return `${provider}:source:${source}`;
  }

  const durationBucket = Math.round(Number(row.duration_seconds || 0) / 2) * 2;
  return `${provider}:title:${title}:duration:${durationBucket}`;
}

function stockSeriesFingerprint(
  row: LibrarySemanticRow,
  providerId: string,
): string | null {
  if (providerId !== "pexels" && providerId !== "pixabay") {
    return null;
  }

  const metadata = parseMetadata(row.metadata_json);
  const provider = objectValue(metadata?.provider);
  const providerMetadata = objectValue(provider?.metadata);
  const creator = stockCreator(providerMetadata, providerId);

  if (!creator) {
    return null;
  }

  const motif =
    providerId === "pexels"
      ? pexelsSeriesMotif(providerMetadata)
      : pixabaySeriesMotif(providerMetadata);

  if (!motif) {
    return null;
  }

  const durationBucket = Math.round(Number(row.duration_seconds || 0) / 5) * 5;
  return `${creator}:${motif}:duration:${durationBucket}`;
}

function parseMetadata(
  rawMetadata?: string | null,
): Record<string, unknown> | null {
  if (!rawMetadata) {
    return null;
  }

  try {
    const metadata = JSON.parse(rawMetadata) as unknown;
    return objectValue(metadata);
  } catch {
    return null;
  }
}

function stockCreator(
  providerMetadata: Record<string, unknown> | null,
  providerId: string,
): string | null {
  const candidate =
    providerId === "pexels"
      ? providerMetadata?.photographer
      : providerMetadata?.user;

  return typeof candidate === "string" && candidate.trim()
    ? normalizedToken(candidate)
    : null;
}

function pexelsSeriesMotif(
  providerMetadata: Record<string, unknown> | null,
): string | null {
  const slugTokens = providerSlugTokens(providerMetadata);

  if (!slugTokens.length) {
    return null;
  }

  const tokenSet = new Set(slugTokens);

  if (
    tokenSet.has("halloween") &&
    (tokenSet.has("party") ||
      tokenSet.has("costume") ||
      tokenSet.has("costumed") ||
      tokenSet.has("zombie"))
  ) {
    return "halloween party";
  }

  if (tokenSet.has("christmas") && tokenSet.has("party")) {
    return "christmas party";
  }

  if (tokenSet.has("wedding") && tokenSet.has("dance")) {
    return "wedding dance";
  }

  return null;
}

function providerSlugTokens(
  providerMetadata: Record<string, unknown> | null,
): string[] {
  const providerPage = providerMetadata?.provider_page;

  if (typeof providerPage !== "string") {
    return [];
  }

  const slug = providerPage
    .split("/")
    .filter(Boolean)
    .at(-1)
    ?.replace(/-\d+$/u, "");

  if (!slug) {
    return [];
  }

  return normalizedToken(slug)
    .split(" ")
    .filter((token) => token.length > 2);
}

function pixabaySeriesMotif(
  providerMetadata: Record<string, unknown> | null,
): string | null {
  const tags = providerMetadata?.tags;

  if (typeof tags !== "string") {
    return null;
  }

  const normalizedTags = tags
    .split(",")
    .map((tag) => normalizedToken(tag))
    .filter(Boolean);

  if (normalizedTags.length < 6) {
    return null;
  }

  return normalizedTags.slice(0, 6).join(" ");
}

function rowIsBetterCandidate(
  candidate: LibrarySemanticRow,
  existing: LibrarySemanticRow,
): boolean {
  const candidateQuality = Number(
    candidate.quality_score || candidate.score || 0,
  );
  const existingQuality = Number(existing.quality_score || existing.score || 0);

  if (candidateQuality !== existingQuality) {
    return candidateQuality > existingQuality;
  }

  return sortableDate(candidate.updated_at) > sortableDate(existing.updated_at);
}

function sortableDate(value: string | null): number {
  if (!value) {
    return 0;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function providerSourceFingerprint(rawMetadata?: string | null): string | null {
  if (!rawMetadata) {
    return null;
  }

  try {
    const metadata = JSON.parse(rawMetadata) as Record<string, unknown>;
    const provider = objectValue(metadata.provider);
    const providerMetadata = objectValue(provider?.metadata);
    const providerFile = objectValue(providerMetadata?.file);
    const candidates = [
      metadata.source_id,
      metadata.source_url,
      provider?.source_id,
      provider?.video_id,
      provider?.videoId,
      provider?.url,
      provider?.source_url,
      provider?.webpage_url,
      providerMetadata?.external_id,
      providerMetadata?.id,
      providerMetadata?.video_id,
      providerMetadata?.videoId,
      providerMetadata?.provider_page,
      providerMetadata?.webpage_url,
      providerMetadata?.download_url,
      providerFile?.id,
      providerFile?.link,
      providerFile?.url,
      objectValue(metadata.youtube)?.id,
    ];

    for (const candidate of candidates) {
      if (typeof candidate !== "string" && typeof candidate !== "number") {
        continue;
      }

      const normalized = normalizedToken(String(candidate));

      if (normalized.length >= 6) {
        return normalized;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizedLibraryTitle(title: string): string {
  return normalizedToken(
    title
      .replace(/\s*·\s*\d{1,2}:\d{2}(?::\d{2})?-\d{1,2}:\d{2}(?::\d{2})?$/u, "")
      .replace(/[\s.]+style\s*:\s*.*$/iu, "")
      .replace(/[\s.]+lighting\s*:\s*.*$/iu, "")
      .replace(/^\s*ai\s+/iu, ""),
  );
}

function normalizedToken(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}
