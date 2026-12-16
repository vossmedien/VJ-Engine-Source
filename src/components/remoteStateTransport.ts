import { hasPlayerStateShape } from "../lib/player";
import type { RemotePayload } from "./useRemoteTransportState";

export const remoteStateProtocolVersion = 1;

export type RemoteStateEnvelope = {
  baseRevision?: number;
  payload?: unknown;
  protocolVersion?: number;
  revision?: number;
  type?: string;
};

export type RemoteStateResolution = {
  applied: boolean;
  payload: RemotePayload | null;
  resync: boolean;
  revision: number | null;
};

export function resolveRemoteStateEnvelope(
  current: RemotePayload | null,
  currentRevision: number | null,
  envelope: RemoteStateEnvelope,
): RemoteStateResolution {
  if (envelope.type === "state") {
    if (
      envelope.protocolVersion !== remoteStateProtocolVersion ||
      !hasRemotePayloadShape(envelope.payload)
    ) {
      return unchanged(current, currentRevision, true);
    }

    const revision = validRevision(envelope.revision);
    if (revision === null) return unchanged(current, currentRevision, true);
    if (remotePayloadRevision(envelope.payload) !== revision) {
      return unchanged(current, currentRevision, true);
    }

    return resolveRemotePayloadSnapshot(
      current,
      currentRevision,
      envelope.payload,
    );
  }

  if (envelope.type !== "state-delta") {
    return unchanged(current, currentRevision, false);
  }

  const baseRevision = validRevision(envelope.baseRevision);
  const revision = validRevision(envelope.revision);
  const patch = playerVisualPatch(envelope.payload);
  if (
    envelope.protocolVersion === remoteStateProtocolVersion &&
    revision !== null &&
    currentRevision !== null &&
    revision <= currentRevision
  ) {
    return unchanged(current, currentRevision, false);
  }
  if (
    envelope.protocolVersion !== remoteStateProtocolVersion ||
    !current ||
    currentRevision === null ||
    baseRevision !== currentRevision ||
    revision === null ||
    revision <= baseRevision ||
    !patch
  ) {
    return unchanged(current, currentRevision, true);
  }

  return {
    applied: true,
    payload: {
      ...current,
      remote: current.remote.transport
        ? {
            ...current.remote,
            transport: {
              ...current.remote.transport,
              revision,
            },
          }
        : current.remote,
      playerState: {
        ...current.playerState,
        visual: patch.visual,
      },
    },
    resync: false,
    revision,
  };
}

export function resolveRemotePayloadSnapshot(
  current: RemotePayload | null,
  currentRevision: number | null,
  next: RemotePayload,
): RemoteStateResolution {
  if (!hasRemotePayloadShape(next)) {
    return unchanged(current, currentRevision, true);
  }

  const revision = remotePayloadRevision(next);
  if (revision === null) {
    return unchanged(current, currentRevision, true);
  }
  if (currentRevision !== null && revision <= currentRevision) {
    return unchanged(current, currentRevision, false);
  }

  return {
    applied: true,
    payload: next,
    resync: false,
    revision,
  };
}

export function remotePayloadRevision(
  payload: RemotePayload | null,
): number | null {
  return validRevision(payload?.remote.transport?.revision);
}

function hasRemotePayloadShape(value: unknown): value is RemotePayload {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RemotePayload>;
  return Boolean(
    candidate.remote &&
    typeof candidate.remote === "object" &&
    Array.isArray(candidate.displays) &&
    hasPlayerStateShape(candidate.playerState),
  );
}

function playerVisualPatch(
  value: unknown,
): { visual: RemotePayload["playerState"]["visual"] } | null {
  if (!value || typeof value !== "object") return null;
  const playerState = (value as { playerState?: unknown }).playerState;
  if (!playerState || typeof playerState !== "object") return null;
  const visual = (playerState as { visual?: unknown }).visual;
  return visual && typeof visual === "object"
    ? { visual: visual as RemotePayload["playerState"]["visual"] }
    : null;
}

function validRevision(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : null;
}

function unchanged(
  payload: RemotePayload | null,
  revision: number | null,
  resync: boolean,
): RemoteStateResolution {
  return { applied: false, payload, resync, revision };
}
