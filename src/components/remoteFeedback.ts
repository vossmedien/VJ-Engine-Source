import { formatMessage, type Messages } from "../i18n";
import type { PlayerState } from "../lib/player";

export type RemoteFeedbackTone = "error" | "success";

export type RemoteFeedbackItem = {
  id: number;
  message: string;
  tone: RemoteFeedbackTone;
};

const quietCommands = new Set([
  "set-energy",
  "set-max-clip-loops",
  "set-sensitivity",
  "set-switch-interval",
  "set-visual-offset",
]);

export function remoteCommandPendingKey(
  command: Record<string, unknown>,
): string | null {
  const name = String(command.command ?? "");

  if (quietCommands.has(name)) {
    return null;
  }

  if (
    name === "play-clip" ||
    name === "queue-next" ||
    name === "remove-clip" ||
    name === "reorder-clip"
  ) {
    return `${name}:${String(command.clipId ?? "")}`;
  }

  if (name === "delete-library-asset" || name === "accept-library-review") {
    return `${name}:${String(command.assetId ?? "")}`;
  }

  if (name === "set-provider-enabled") {
    return `${name}:${String(command.providerId ?? "")}`;
  }

  if (name === "set-party-mode") {
    return `${name}:${String(command.mode ?? "")}`;
  }

  return name || null;
}

export function remoteCommandFeedback(
  messages: Messages,
  command: Record<string, unknown>,
  playerState: PlayerState | null | undefined,
): string | null {
  const name = String(command.command ?? "");

  if (quietCommands.has(name)) {
    return null;
  }

  switch (name) {
    case "previous":
      return messages.remote.feedback.previous;
    case "next":
      return messages.remote.feedback.next;
    case "set-playing":
      return command.playing
        ? messages.remote.feedback.play
        : messages.remote.feedback.pause;
    case "toggle-playing":
      return playerState?.playing
        ? messages.remote.feedback.pause
        : messages.remote.feedback.play;
    case "set-blackout":
      return command.enabled
        ? messages.remote.feedback.blackout
        : messages.remote.feedback.clearBlackout;
    case "toggle-blackout":
      return playerState?.controls.blackout
        ? messages.remote.feedback.clearBlackout
        : messages.remote.feedback.blackout;
    case "set-style":
      return messages.remote.feedback.styleChanged;
    case "set-autoplay-enabled":
      return command.enabled
        ? messages.remote.feedback.autoplayResume
        : messages.remote.feedback.autoplayStop;
    case "start-live":
      return messages.remote.feedback.liveAudio;
    case "start-system-audio":
      return messages.remote.feedback.systemAudio;
    case "start-simulator":
      return messages.remote.feedback.simulator;
    case "stop-beatclock":
      return messages.remote.feedback.stopBeatClock;
    case "tap-bpm":
      return messages.remote.feedback.tapBpm;
    case "toggle-bpm-lock":
      return messages.remote.feedback.lockBpm;
    case "ban-current-clip":
      return messages.remote.feedback.banClip;
    case "refresh-library":
      return messages.remote.feedback.refreshLibrary;
    case "reset-session":
      return messages.queue.newSessionToastDetail;
    case "open-output":
      return messages.remote.feedback.openOutput;
    case "close-output":
      return messages.remote.feedback.closeOutput;
    case "set-provider-enabled":
      return command.enabled
        ? messages.remote.feedback.providerEnabled
        : messages.remote.feedback.providerDisabled;
    case "set-party-mode":
      return command.enabled
        ? messages.remote.feedback.modeEnabled
        : messages.remote.feedback.modeDisabled;
    case "play-clip":
      return messages.remote.feedback.playClip;
    case "queue-next":
      return messages.remote.feedback.queueNext;
    case "reorder-clip":
      return messages.queue.reorderedToastTitle;
    case "remove-clip":
      return messages.remote.feedback.removeClip;
    case "remove-clips":
      return formatMessage(messages.queue.removeSelectedToastDetail, {
        count: Array.isArray(command.clipIds) ? command.clipIds.length : 0,
      });
    case "delete-library-asset":
      return messages.remote.feedback.deleteClip;
    case "accept-library-review":
      return messages.remote.feedback.acceptReview;
    default:
      return messages.remote.feedback.actionDone;
  }
}
