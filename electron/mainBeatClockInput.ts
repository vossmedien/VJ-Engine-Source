import { sanitizeBeatClockState } from "./beatClockBridge";

export function createRendererBeatClockUpdater(options: {
  onLiveAudioChange: (active: boolean) => boolean;
  onLiveAudioStarted: () => void;
  onSourceModeChanged: () => void;
  updateSystemAudio: (candidate: unknown) => void;
}) {
  return (candidate: unknown): void => {
    const nextState = sanitizeBeatClockState(candidate);
    options.updateSystemAudio(candidate);
    if (!nextState) return;

    const liveAudioInputActive = nextState.mode === "live";
    if (!options.onLiveAudioChange(liveAudioInputActive)) return;
    if (liveAudioInputActive) options.onLiveAudioStarted();
    options.onSourceModeChanged();
  };
}
