import type {
  PlaybackTrackSourceStatus,
  TrackSourcesStatus,
  TrackSourceSelectionMode,
} from "./trackSourceContracts";

export type TrackSourceSelection = NonNullable<TrackSourcesStatus["selection"]>;
export type TrackSourceSelectionSettings = {
  mode: TrackSourceSelectionMode;
  selectedSourceId: string | null;
};

export class TrackSourceAuthority {
  private automaticAuthorityId: string | null = null;
  private automaticAuthorityHealthyAt = 0;
  private switchCandidate: { count: number; id: string } | null = null;

  reset(): void {
    this.automaticAuthorityId = null;
    this.automaticAuthorityHealthyAt = 0;
    this.switchCandidate = null;
  }

  stabilize(
    proposed: TrackSourceSelection,
    sources: PlaybackTrackSourceStatus[],
    mode: TrackSourceSelectionMode,
    now: number,
    graceMs = 5_000,
  ): TrackSourceSelection {
    if (mode === "manual") {
      this.switchCandidate = null;
      return proposed;
    }
    const desiredId = proposed.authoritativeSourceId;
    if (!this.automaticAuthorityId) {
      if (desiredId) this.adopt(desiredId, now);
      return proposed;
    }

    const current = sources.find(
      (source) => source.id === this.automaticAuthorityId,
    );
    const desired = sources.find((source) => source.id === desiredId);
    const currentStrength = authorityStrength(current);
    const desiredStrength = authorityStrength(desired);

    if (desiredId === this.automaticAuthorityId) {
      if (currentStrength > 0) this.automaticAuthorityHealthyAt = now;
      this.switchCandidate = null;
      return proposed;
    }
    if (
      this.confirmStrongerCandidate(desiredId, desiredStrength, currentStrength)
    ) {
      this.adopt(desiredId!, now);
      return { ...proposed, reason: "confirmed-switch" };
    }
    if (currentStrength > 0) {
      this.automaticAuthorityHealthyAt = now;
      return retainedSelection(this.automaticAuthorityId);
    }
    if (now - this.automaticAuthorityHealthyAt < graceMs) {
      return retainedSelection(this.automaticAuthorityId);
    }

    this.reset();
    return { ...proposed, authoritativeSourceId: null, reason: "none" };
  }

  private adopt(sourceId: string, now: number): void {
    this.automaticAuthorityId = sourceId;
    this.automaticAuthorityHealthyAt = now;
    this.switchCandidate = null;
  }

  private confirmStrongerCandidate(
    desiredId: string | null,
    desiredStrength: number,
    currentStrength: number,
  ): boolean {
    if (!desiredId || desiredStrength <= currentStrength) {
      this.switchCandidate = null;
      return false;
    }
    this.switchCandidate =
      this.switchCandidate?.id === desiredId
        ? { id: desiredId, count: this.switchCandidate.count + 1 }
        : { id: desiredId, count: 1 };
    return this.switchCandidate.count >= 2;
  }
}

export function resolveSourceSelection(
  sources: PlaybackTrackSourceStatus[],
  settings: TrackSourceSelectionSettings,
): TrackSourceSelection {
  if (settings.mode === "manual") {
    const selected = sources.find(
      (source) => source.id === settings.selectedSourceId,
    );
    return {
      mode: "manual",
      selectedSourceId: settings.selectedSourceId,
      authoritativeSourceId: selected?.id ?? null,
      reason: selected ? "manual" : "none",
    };
  }

  const candidates: Array<{
    reason: TrackSourceSelection["reason"];
    sources: PlaybackTrackSourceStatus[];
  }> = [
    { reason: "single-live-source", sources: sources.filter(isLiveSource) },
    {
      reason: "single-running-source",
      sources: sources.filter(isRunningSource),
    },
    {
      reason: "single-available-dj-source",
      sources: sources.filter(isAvailableDjSource),
    },
    {
      reason: "single-plan-source",
      sources: sources.filter(isAvailablePlanSource),
    },
  ];
  const match = candidates.find((candidate) => candidate.sources.length === 1);
  return {
    mode: "auto",
    selectedSourceId: null,
    authoritativeSourceId: match?.sources[0]?.id ?? null,
    reason: match?.reason ?? "none",
  };
}

function retainedSelection(sourceId: string): TrackSourceSelection {
  return {
    authoritativeSourceId: sourceId,
    mode: "auto",
    reason: "hysteresis-retained",
    selectedSourceId: null,
  };
}

function authorityStrength(
  source: PlaybackTrackSourceStatus | undefined,
): number {
  if (!source || source.health === "error") return 0;
  if (isLiveSource(source)) return 3;
  if (isRunningSource(source)) return 2;
  return isAvailableDjSource(source) ? 1 : 0;
}

function isLiveSource(source: PlaybackTrackSourceStatus): boolean {
  return Boolean(
    source.connected &&
    source.currentTrack &&
    (source.confidence ?? source.currentTrack.confidence ?? 0.8) >= 0.75,
  );
}

function isRunningSource(source: PlaybackTrackSourceStatus): boolean {
  return source.running && source.available && source.health !== "error";
}

function isAvailableDjSource(source: PlaybackTrackSourceStatus): boolean {
  return Boolean(
    source.available &&
    source.kind !== "desktop-player" &&
    source.capabilities.currentTrack &&
    source.health !== "error",
  );
}

function isAvailablePlanSource(source: PlaybackTrackSourceStatus): boolean {
  return Boolean(
    source.available &&
    source.capabilities.upcomingTracks &&
    source.upcomingTracks.length > 0 &&
    source.health !== "error",
  );
}
