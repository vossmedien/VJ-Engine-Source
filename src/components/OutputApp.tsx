import { VideoStage } from "./VideoStage";
import "../styles/video-stage.css";
import type { PlayerCommand, PlayerState } from "../lib/player";
import type { Messages } from "../i18n";

export function OutputApp({
  playerState,
  dispatchPlayerCommand,
  messages,
}: {
  playerState: PlayerState;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  messages: Messages;
}) {
  return (
    <main className="output-shell" aria-label={messages.output.fullscreenLabel}>
      <VideoStage
        state={playerState}
        messages={messages}
        outputMode
        onLayerError={(layer, message) =>
          dispatchPlayerCommand({
            type: "mark-layer-error",
            layer,
            message,
          })
        }
        onLoopLimit={() => dispatchPlayerCommand({ type: "loop-limit-next" })}
      />
    </main>
  );
}
