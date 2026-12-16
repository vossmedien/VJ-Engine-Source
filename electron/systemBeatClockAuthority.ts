import type { BridgeBeatClockState } from "./beatClockBridge";

const DEFAULT_RENDERER_FRESHNESS_MS = 1000;

export class SystemBeatClockAuthority {
  private state: BridgeBeatClockState | null = null;
  private rendererUpdatedAtMs: number | null = null;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly rendererFreshnessMs = DEFAULT_RENDERER_FRESHNESS_MS,
  ) {}

  current(): BridgeBeatClockState | null {
    return this.state;
  }

  reset(state: BridgeBeatClockState): BridgeBeatClockState {
    this.rendererUpdatedAtMs = null;
    this.state = state;
    return state;
  }

  updateRenderer(state: BridgeBeatClockState): BridgeBeatClockState {
    this.rendererUpdatedAtMs = this.now();
    this.state = state;
    return state;
  }

  updateMain(state: BridgeBeatClockState): BridgeBeatClockState {
    if (!this.rendererIsFresh()) {
      this.state = state;
    }

    return this.state ?? state;
  }

  forceMain(state: BridgeBeatClockState): BridgeBeatClockState {
    this.state = state;
    return state;
  }

  private rendererIsFresh(): boolean {
    return (
      this.rendererUpdatedAtMs !== null &&
      this.now() - this.rendererUpdatedAtMs <= this.rendererFreshnessMs
    );
  }
}
