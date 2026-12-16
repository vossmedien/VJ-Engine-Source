import type { MediaClip } from "./playerState";

export type SegmentMetadataSource = {
  metadata_json: string | null;
  score: number;
};

type ParsedSegmentMetadata = {
  anchor?: MediaClip["segmentAnchor"];
  motion?: number;
};

export function segmentClipMetadata(
  segment: SegmentMetadataSource,
): Partial<MediaClip> {
  const metadata = parseSegmentMetadata(segment.metadata_json);

  return {
    ...(metadata.anchor ? { segmentAnchor: metadata.anchor } : {}),
    ...(metadata.motion !== undefined
      ? { segmentMotion: metadata.motion }
      : {}),
    segmentScore: clampNumber(segment.score, 0, 1),
  };
}

export function segmentRankScore(segment: SegmentMetadataSource): number {
  const metadata = parseSegmentMetadata(segment.metadata_json);
  const anchorBonus =
    metadata.anchor === "scene"
      ? 0.1
      : metadata.anchor === "initial"
        ? 0.04
        : metadata.anchor === "fallback"
          ? -0.08
          : 0;
  const motionBonus = (metadata.motion ?? 0) * 0.24;

  return roundScore(segment.score + anchorBonus + motionBonus);
}

function parseSegmentMetadata(value: string | null): ParsedSegmentMetadata {
  const metadata = parseJsonObject(value);
  const motion = optionalNumber(metadata.motion, 0, 1);

  return {
    ...segmentAnchor(metadata),
    ...(motion !== undefined ? { motion } : {}),
  };
}

function segmentAnchor(
  metadata: Record<string, unknown>,
): Pick<ParsedSegmentMetadata, "anchor"> {
  if (metadata.scene_anchor === true) {
    return { anchor: "scene" };
  }

  if (metadata.initial_anchor === true) {
    return { anchor: "initial" };
  }

  if (metadata.fallback === true) {
    return { anchor: "fallback" };
  }

  return {};
}

function parseJsonObject(value: string | null): Record<string, unknown> {
  if (!value) {
    return {};
  }

  try {
    const parsed = JSON.parse(value);

    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function optionalNumber(
  value: unknown,
  min: number,
  max: number,
): number | undefined {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return undefined;
  }

  return clampNumber(number, min, max);
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, value));
}

function roundScore(value: number): number {
  return Math.round(value * 1000) / 1000;
}
