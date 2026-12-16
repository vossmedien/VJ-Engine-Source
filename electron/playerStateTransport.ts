import type { PlayerCommand, PlayerState } from "./playerState";

export const playerStateTransportProtocolVersion = 1;

export type PlayerStateFastPatch = Pick<PlayerState, "visual">;

export type PlayerStateDeltaEnvelope = {
  baseRevision: number;
  patch: PlayerStateFastPatch;
  protocolVersion: typeof playerStateTransportProtocolVersion;
  revision: number;
};

export type PlayerStateSnapshotMetadata = {
  protocolVersion: typeof playerStateTransportProtocolVersion;
  revision: number;
};

export type PlayerStateSnapshotEnvelope = PlayerStateSnapshotMetadata & {
  state: PlayerState;
};

export type PlayerStateSnapshotResolution = {
  applied: boolean;
  revision: number;
  state: PlayerState;
};

export async function runPlayerStateResync<T>({
  isActive,
  load,
  onState,
}: {
  isActive: () => boolean;
  load: () => Promise<T>;
  onState: (state: T) => void;
}): Promise<boolean> {
  try {
    const state = await load();
    if (!isActive()) return false;
    onState(state);
    return true;
  } catch {
    return false;
  }
}

export function createPlayerStateSnapshotEnvelope(
  state: PlayerState,
  revision: number,
): PlayerStateSnapshotEnvelope {
  return {
    protocolVersion: playerStateTransportProtocolVersion,
    revision,
    state,
  };
}

export function resolvePlayerStateSnapshot(
  currentState: PlayerState | null,
  currentRevision: number | null,
  candidate: unknown,
): PlayerStateSnapshotResolution | null {
  if (!hasPlayerStateSnapshotEnvelopeShape(candidate)) return null;
  if (
    currentState &&
    currentRevision !== null &&
    candidate.revision < currentRevision
  ) {
    return {
      applied: false,
      revision: currentRevision,
      state: currentState,
    };
  }

  return {
    applied: true,
    revision: candidate.revision,
    state: candidate.state,
  };
}

export function isFastPlayerStateCommand(command: PlayerCommand): boolean {
  return command.type === "scheduler-frame";
}

export function createPlayerStateFastPatch(
  previous: PlayerState | null,
  current: PlayerState,
): PlayerStateFastPatch | null {
  if (!previous) return null;

  for (const key of Object.keys(current) as Array<keyof PlayerState>) {
    if (key !== "visual" && !Object.is(previous[key], current[key])) {
      return null;
    }
  }

  return Object.is(previous.visual, current.visual)
    ? null
    : { visual: current.visual };
}

export function applyPlayerStateFastPatch(
  state: PlayerState,
  patch: PlayerStateFastPatch,
): PlayerState {
  return {
    ...state,
    visual: patch.visual,
  };
}

export function applyPlayerStateDelta(
  state: PlayerState | null,
  stateRevision: number | null,
  envelope: PlayerStateDeltaEnvelope,
): { state: PlayerState; revision: number } | null {
  if (
    !state ||
    stateRevision === null ||
    envelope?.protocolVersion !== playerStateTransportProtocolVersion ||
    envelope.baseRevision !== stateRevision ||
    !Number.isSafeInteger(envelope.revision) ||
    envelope.revision <= envelope.baseRevision ||
    !hasPlayerStateFastPatchShape(envelope.patch)
  ) {
    return null;
  }

  return {
    revision: envelope.revision,
    state: applyPlayerStateFastPatch(state, envelope.patch),
  };
}

export function hasPlayerStateSnapshotMetadataShape(
  value: unknown,
): value is PlayerStateSnapshotMetadata {
  if (!value || typeof value !== "object") return false;
  const metadata = value as Partial<PlayerStateSnapshotMetadata>;
  return (
    metadata.protocolVersion === playerStateTransportProtocolVersion &&
    Number.isSafeInteger(metadata.revision) &&
    Number(metadata.revision) >= 0
  );
}

export function hasPlayerStateSnapshotEnvelopeShape(
  value: unknown,
): value is PlayerStateSnapshotEnvelope {
  if (!hasPlayerStateSnapshotMetadataShape(value)) return false;
  return hasPlayerStateShape(
    (value as Partial<PlayerStateSnapshotEnvelope>).state,
  );
}

export function hasPlayerStateFastPatchShape(
  value: unknown,
): value is PlayerStateFastPatch {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return Boolean(record.visual && typeof record.visual === "object");
}

function hasPlayerStateShape(value: unknown): value is PlayerState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<PlayerState>;
  return Boolean(state.visual && state.layers && Array.isArray(state.playlist));
}
