import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import type { Messages } from "../i18n";
import type { PlayerCommand, PlayerState } from "../lib/player";

type ControlCommandRailProps = {
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  messages: Messages;
  playerState: PlayerState;
};

export function ControlCommandRail({
  dispatchPlayerCommand,
  messages,
  playerState,
}: ControlCommandRailProps) {
  return (
    <aside
      className="command-rail"
      aria-label={messages.controls.playbackControls}
    >
      <button
        className="rail-button"
        type="button"
        onClick={() =>
          dispatchPlayerCommand({
            type: "set-playing",
            playing: !playerState.playing,
          })
        }
        title={
          playerState.playing ? messages.controls.pause : messages.controls.play
        }
      >
        {playerState.playing ? <Pause size={19} /> : <Play size={19} />}
        <span>
          {playerState.playing
            ? messages.controls.pause
            : messages.controls.play}
        </span>
      </button>
      <div className="rail-transport-group">
        <button
          className="rail-button"
          type="button"
          onClick={() => dispatchPlayerCommand({ type: "previous" })}
          title={messages.controls.previousClip}
        >
          <SkipBack size={19} />
          <span>{messages.controls.previous}</span>
        </button>
        <button
          className="rail-button"
          type="button"
          onClick={() => dispatchPlayerCommand({ type: "next" })}
          title={messages.controls.nextClip}
        >
          <SkipForward size={19} />
          <span>{messages.controls.next}</span>
        </button>
      </div>
      <button
        className={
          playerState.crossfade <= 0.05 ? "rail-button selected" : "rail-button"
        }
        type="button"
        onClick={() =>
          dispatchPlayerCommand({ type: "set-crossfade", value: 0 })
        }
        title={messages.controls.fadeToA}
        aria-label={messages.controls.fadeToA}
      >
        <strong>A</strong>
      </button>
      <button
        className={
          playerState.crossfade >= 0.95 ? "rail-button selected" : "rail-button"
        }
        type="button"
        onClick={() =>
          dispatchPlayerCommand({ type: "set-crossfade", value: 1 })
        }
        title={messages.controls.fadeToB}
        aria-label={messages.controls.fadeToB}
      >
        <strong>B</strong>
      </button>
    </aside>
  );
}
