import {
  reviewTagLabels,
  unsupportedSpatialVideoTitleKeywords,
  unusableYoutubeTitleKeywords,
} from "./libraryReviewRules";

export type LibraryRow = {
  id: string;
  title: string;
  provider_id: string;
  duration_seconds: number;
  fps?: number | null;
  motion: number;
  scene_cut_count: number | null;
  score: number;
  quality_score: number;
  proxy_path: string;
  poster_path: string | null;
  folder_id: string | null;
  folder_name: string | null;
  created_at: string | null;
  updated_at: string | null;
  tags: string | null;
  metadata_json: string | null;
  track_ids: string | null;
  track_contexts: string | null;
  track_links_json: string | null;
  track_link_revision: number | null;
  track_links_authoritative: number | null;
};

type PlaylistSafetyOptions = {
  maxNetworkDurationSeconds: number;
  minNetworkDurationSeconds: number;
  minNetworkMotion: number;
  minNetworkSceneCuts: number;
  playlistSafeOnly: boolean;
};

const networkProviderIds = new Set(["pexels", "pixabay", "youtube"]);
const directStockProviderIds = new Set(["pexels", "pixabay"]);
const aiProviderId = "ai-google";
const demoFallbackTitles = new Set([
  "color-bars-b",
  "fractal-c",
  "neon-grid-a",
]);
const autoPlaylistRejectedTags = new Set([
  "image",
  "needs-review",
  "off-theme",
  "photo",
  "slideshow",
  "slideshow-montage",
  "static",
  "stock-footage",
  "stock-video",
  "still-image",
  "test-pattern",
  "too-dark",
  "unsupported-spatial-video",
  "visualizer-strobe",
]);
const defaultAiMinPlaylistSeconds = 10;
const montageMinDurationSeconds = 90;
const montageMaxMotion = 0.045;
const montageMinTextRisk = 0.33;
const montageMaxSceneCuts = 12;
const partyThemeKeywords = [
  "berghain",
  "club crowd",
  "club footage",
  "concert crowd",
  "crowd",
  "dance floor",
  "disco crowd",
  "festival crowd",
  "hands up",
  "nightclub",
  "party",
  "rave",
  "warehouse crowd",
  "warehouse rave",
];
const offThemeScenicKeywords = [
  "aerial view",
  "animal",
  "beach",
  "carnivorous",
  "coast",
  "drone footage",
  "feline",
  "forest",
  "island",
  "leopard",
  "mallorca",
  "mammal",
  "mountain",
  "nature",
  "ocean",
  "outdoors",
  "park",
  "scenery",
  "sea",
  "spain",
  "travel",
  "tourism",
  "waterfall",
  "waves",
  "wild life",
  "wildlife",
  "zoo",
];
const partyRejectedStockKeywords = [
  "ai generative",
  "animal",
  "horse",
  "leopard",
  "mammal",
  "phaeton",
  "tourism",
  "travel",
  "wildlife",
  "zoo",
];
const stockVideoKeywords = [
  "adobe stock",
  "artgrid",
  "envato",
  "free 4k stock",
  "free hd stock",
  "free stock",
  "getty images",
  "istock",
  "motion array",
  "pexels",
  "pixabay",
  "pond5",
  "royalty free",
  "shutterstock",
  "stock footage",
  "stock video",
  "storyblocks",
  "videvo",
];
const staticVideoKeywords = [
  "date slideshow",
  "dated slideshow",
  "image slideshow",
  "photo montage",
  "photo slideshow",
  "still image",
  "still photo",
  "tiny dance loop",
  "tiny party loop",
];

export function rowLooksLikeDemoFallback(row: LibraryRow): boolean {
  return (
    row.provider_id === "local-folder" &&
    demoFallbackTitles.has(row.title.trim().toLowerCase())
  );
}

export function rowMatchesPlaylistSafety(
  row: LibraryRow,
  options: PlaylistSafetyOptions,
): boolean {
  if (!options.playlistSafeOnly) {
    return true;
  }

  if (
    row.provider_id === aiProviderId &&
    Number(row.duration_seconds) < defaultAiMinPlaylistSeconds
  ) {
    return false;
  }

  const passesReviewGate =
    rowHasUserAcceptedTag(row) ||
    (!rowLooksLikeUnsupportedSpatialVideo(row) &&
      !rowLooksLikeUnusableVisualizer(row) &&
      !rowLooksLikeStaticVideo(row) &&
      !rowLooksLikeStaticMontage(row) &&
      !rowLooksOffTheme(row) &&
      !rowLooksLikePartyRejectedStock(row) &&
      !rowLooksLikeStockVideo(row) &&
      !rowHasRejectedPlaylistTag(row));

  return (
    passesReviewGate &&
    rowMatchesNetworkGate(
      row,
      options.minNetworkDurationSeconds,
      options.maxNetworkDurationSeconds,
      options.minNetworkMotion,
      options.minNetworkSceneCuts,
    )
  );
}

export function playlistReviewTags(row: LibraryRow): string[] {
  const tags = new Set(parseTags(row.tags));

  if (rowHasUserAcceptedTag(row)) {
    reviewTagLabels.forEach((tag) => tags.delete(tag));
    return [...tags];
  }

  if (rowLooksLikeUnusableVisualizer(row)) {
    tags.add("needs-review");
    tags.add("visualizer-strobe");
  }

  if (rowLooksLikeUnsupportedSpatialVideo(row)) {
    tags.add("needs-review");
    tags.add("unsupported-spatial-video");
  }

  if (rowLooksLikeStaticVideo(row) || rowLooksLikeStaticMontage(row)) {
    tags.add("needs-review");
    tags.add("slideshow-montage");
  }

  if (rowLooksLikeStockVideo(row)) {
    tags.add("needs-review");
    tags.add("stock-footage");
  }

  if (rowLooksOffTheme(row)) {
    tags.add("needs-review");
    tags.add("off-theme");
  }

  return [...tags];
}

function rowLooksLikeUnusableVisualizer(row: LibraryRow): boolean {
  if (row.provider_id !== "youtube") {
    return false;
  }

  const title = row.title.trim().toLowerCase();
  return unusableYoutubeTitleKeywords.some((keyword) =>
    title.includes(keyword),
  );
}

function rowLooksLikeUnsupportedSpatialVideo(row: LibraryRow): boolean {
  if (row.provider_id !== "youtube") {
    return false;
  }

  const title = row.title.trim().toLowerCase();
  return unsupportedSpatialVideoTitleKeywords.some((keyword) =>
    title.includes(keyword),
  );
}

function rowLooksLikeStaticVideo(row: LibraryRow): boolean {
  if (!networkProviderIds.has(row.provider_id)) {
    return false;
  }

  const haystack = rowSearchText(row);

  return staticVideoKeywords.some((keyword) => haystack.includes(keyword));
}

function rowLooksLikeStaticMontage(row: LibraryRow): boolean {
  if (row.provider_id !== "youtube") {
    return false;
  }

  const tags = parseTags(row.tags);
  const sceneCutCount = Number(row.scene_cut_count ?? 0);

  return (
    Number(row.duration_seconds) >= montageMinDurationSeconds &&
    Number(row.motion) <= montageMaxMotion &&
    metadataTextRisk(row.metadata_json) >= montageMinTextRisk &&
    sceneCutCount <= montageMaxSceneCuts &&
    (tags.includes("low-motion") ||
      Number(row.motion) <= montageMaxMotion * 0.9)
  );
}

function rowLooksOffTheme(row: LibraryRow): boolean {
  if (!networkProviderIds.has(row.provider_id)) {
    return false;
  }

  const haystack = [row.title, extractProviderText(row.metadata_json)]
    .join(" ")
    .toLowerCase();

  return (
    offThemeScenicKeywords.some((keyword) => haystack.includes(keyword)) &&
    !partyThemeKeywords.some((keyword) => haystack.includes(keyword))
  );
}

function rowLooksLikePartyRejectedStock(row: LibraryRow): boolean {
  if (!directStockProviderIds.has(row.provider_id)) {
    return false;
  }

  const haystack = rowSearchText(row);
  return partyRejectedStockKeywords.some((keyword) =>
    haystack.includes(keyword),
  );
}

function rowMatchesNetworkGate(
  row: LibraryRow,
  minNetworkDurationSeconds: number,
  maxNetworkDurationSeconds: number,
  minNetworkMotion: number,
  minNetworkSceneCuts: number,
): boolean {
  if (!networkProviderIds.has(row.provider_id)) {
    return true;
  }

  const durationMatches =
    (minNetworkDurationSeconds <= 0 ||
      Number(row.duration_seconds) >= minNetworkDurationSeconds) &&
    (maxNetworkDurationSeconds <= 0 ||
      Number(row.duration_seconds) <= maxNetworkDurationSeconds);
  const motionMatches =
    minNetworkMotion <= 0 || Number(row.motion) >= minNetworkMotion;
  const sceneCutMatches =
    minNetworkSceneCuts <= 0 ||
    Number(row.scene_cut_count ?? 0) >= minNetworkSceneCuts;

  return durationMatches && (motionMatches || sceneCutMatches);
}

function rowLooksLikeStockVideo(row: LibraryRow): boolean {
  const tags = parseTags(row.tags);

  if (tags.some((tag) => tag === "stock-footage" || tag === "stock-video")) {
    return true;
  }

  if (directStockProviderIds.has(row.provider_id)) {
    return false;
  }

  const haystack = rowSearchText(row);

  return stockVideoKeywords.some((keyword) => haystack.includes(keyword));
}

function rowSearchText(row: LibraryRow): string {
  return [
    row.title,
    parseTags(row.tags).join(" "),
    extractProviderText(row.metadata_json),
  ]
    .join(" ")
    .toLowerCase();
}

function rowHasRejectedPlaylistTag(row: LibraryRow): boolean {
  return parseTags(row.tags).some((tag) => autoPlaylistRejectedTags.has(tag));
}

function rowHasUserAcceptedTag(row: LibraryRow): boolean {
  return parseTags(row.tags).includes("user-accepted");
}

function extractProviderText(rawMetadata: string | null): string {
  if (!rawMetadata) {
    return "";
  }

  try {
    const metadata = JSON.parse(rawMetadata) as {
      provider?: Record<string, unknown>;
    };
    const provider = metadata.provider ?? {};
    const providerMetadata = provider.metadata;
    const values: unknown[] = [provider.source_url];

    if (typeof providerMetadata === "string") {
      values.push(providerMetadata);
    } else if (providerMetadata && typeof providerMetadata === "object") {
      const record = providerMetadata as Record<string, unknown>;
      values.push(
        record.description,
        record.provider_page,
        record.tags,
        record.title,
        record.url,
        record.webpage_url,
      );
    }

    return collectMetadataStrings(values).join(" ");
  } catch {
    return "";
  }
}

function metadataTextRisk(rawMetadata: string | null): number {
  if (!rawMetadata) {
    return 0;
  }

  try {
    const metadata = JSON.parse(rawMetadata) as {
      analysis?: { text_risk?: unknown };
    };
    const value = Number(metadata.analysis?.text_risk ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function collectMetadataStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => collectMetadataStrings(item));
  }

  if (value && typeof value === "object") {
    return Object.values(value).flatMap((item) => collectMetadataStrings(item));
  }

  return [];
}

function parseTags(rawTags: string | null): string[] {
  if (!rawTags) {
    return [];
  }

  return rawTags
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 24);
}
