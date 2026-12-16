import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { RemoteStat } from "./RemoteControls";
import { RemoteNowSummary } from "./RemoteShellParts";

type RemoteNowStripProps = {
  activeClip: MediaClip | null;
  bpm: number | null | undefined;
  connected: boolean;
  countdownLabel: string;
  countdownProgress: number;
  messages: Messages;
  nextClip: MediaClip | null;
  outputOpen: boolean;
  transitionDurationMs: number;
};

export function RemoteNowStrip({
  activeClip,
  bpm,
  connected,
  countdownLabel,
  countdownProgress,
  messages,
  nextClip,
  outputOpen,
  transitionDurationMs,
}: RemoteNowStripProps) {
  return (
    <section
      className="remote-now-strip"
      aria-label={messages.remote.currentClip}
    >
      <RemoteNowSummary
        activeClip={activeClip}
        countdownLabel={countdownLabel}
        countdownProgress={countdownProgress}
        messages={messages}
        nextClip={nextClip}
        transitionDurationMs={transitionDurationMs}
      />
      <div className="remote-now-metrics">
        <RemoteStat
          label={messages.remote.title}
          value={
            connected
              ? messages.remote.statusOnline
              : messages.remote.statusOffline
          }
        />
        <RemoteStat
          label={messages.remote.output}
          value={
            outputOpen
              ? messages.remote.outputOpen
              : messages.remote.outputClosed
          }
        />
        <RemoteStat
          label={messages.beatClock.bpm}
          value={bpm ? bpm.toFixed(1) : "--"}
        />
      </div>
    </section>
  );
}
