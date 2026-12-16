import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TrackTimelineItem } from "./trackSourceContracts";

const DURATION_TOLERANCE_MS = 3_000;

export function canonicalDjTrackKey(track: TrackTimelineItem): string {
  const isrc = normalizeIsrc(track.isrc);
  if (isrc) return `isrc:${isrc}`;

  const providerTrackId = cleanIdentifier(track.providerTrackId);
  if (providerTrackId) {
    return `provider:${track.providerId}:${providerTrackId}`;
  }

  if (track.localFileFingerprint) {
    return `file:${track.localFileFingerprint}`;
  }

  const identity = normalizedMetadataIdentity(track);
  return `meta:v1:${digest(identity)}`;
}

export function withDjTrackIdentity(
  track: TrackTimelineItem,
): TrackTimelineItem {
  const titleParts = splitTitleRemix(track.title);
  const localFileFingerprint =
    track.localFileFingerprint ??
    localTrackFingerprint(track.uri, track.durationMs);
  const identified = {
    ...track,
    remix: track.remix?.trim() || titleParts.remix || undefined,
    title: titleParts.title || track.title,
    isrc: normalizeIsrc(track.isrc),
    providerTrackId: cleanIdentifier(track.providerTrackId) || undefined,
    localFileFingerprint,
  };
  return {
    ...identified,
    canonicalKey: canonicalDjTrackKey(identified),
  };
}

export function sameDjTrackIdentity(
  left: TrackTimelineItem,
  right: TrackTimelineItem,
): boolean {
  const leftIsrc = normalizeIsrc(left.isrc);
  const rightIsrc = normalizeIsrc(right.isrc);
  if (leftIsrc && rightIsrc) return leftIsrc === rightIsrc;

  const leftProviderId = cleanIdentifier(left.providerTrackId);
  const rightProviderId = cleanIdentifier(right.providerTrackId);
  if (
    left.providerId === right.providerId &&
    leftProviderId &&
    rightProviderId
  ) {
    return leftProviderId === rightProviderId;
  }

  if (left.localFileFingerprint && right.localFileFingerprint) {
    return left.localFileFingerprint === right.localFileFingerprint;
  }

  if (normalizedMetadataIdentity(left) !== normalizedMetadataIdentity(right)) {
    return false;
  }
  if (left.durationMs === undefined || right.durationMs === undefined) {
    return true;
  }
  return Math.abs(left.durationMs - right.durationMs) <= DURATION_TOLERANCE_MS;
}

export function localTrackFingerprint(
  uri: string | undefined,
  durationMs: number | undefined,
): string | undefined {
  const localPath = localPathFromUri(uri);
  if (!localPath) return undefined;
  const normalizedPath = path
    .normalize(localPath)
    .normalize("NFC")
    .toLowerCase();
  const durationBucket = durationMs
    ? Math.round(durationMs / DURATION_TOLERANCE_MS)
    : 0;
  return digest(`${normalizedPath}:${durationBucket}`);
}

export function splitTitleRemix(value: string): {
  remix?: string;
  title: string;
} {
  const title = value.replace(/\s+/gu, " ").trim();
  const match = title.match(
    /^(.*?)\s*[([]\s*([^\])]*(?:mix|remix|edit|version|dub|rework|bootleg)[^\])]*)\s*[)\]]\s*$/iu,
  );
  if (!match) return { title };
  return {
    remix: match[2]?.replace(/\s+/gu, " ").trim() || undefined,
    title: match[1]?.trim() || title,
  };
}

export function normalizeIsrc(value: string | undefined): string | undefined {
  const normalized = value?.replace(/[^a-z0-9]/giu, "").toUpperCase();
  return normalized && /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(normalized)
    ? normalized
    : undefined;
}

function normalizedMetadataIdentity(track: TrackTimelineItem): string {
  const titleParts = splitTitleRemix(track.title);
  return [
    track.artists.map(normalizeText).filter(Boolean).sort().join("&"),
    normalizeText(titleParts.title),
    normalizeText(track.remix || titleParts.remix || ""),
  ].join(":");
}

function localPathFromUri(uri: string | undefined): string | undefined {
  if (!uri) return undefined;
  if (/^file:/iu.test(uri)) {
    try {
      return fileURLToPath(uri);
    } catch {
      return undefined;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(uri)) return undefined;
  return path.isAbsolute(uri) ? uri : undefined;
}

function cleanIdentifier(value: string | undefined): string {
  return (
    value
      ?.trim()
      .replace(/[^a-zA-Z0-9:._-]+/gu, "-")
      .slice(0, 240) ?? ""
  );
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/\b(?:feat|featuring|ft)\.?\b.*$/gu, "")
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

function digest(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 32);
}
