import {
  clampNumber,
  isPartyMode,
  isSafeAssetId,
  isSafeClipId,
  isSafeId,
  isVisualStyle,
  normalizeRemoteTrackContext,
  playlistClipIdsForAsset,
  playlistHasClip,
  queueNextTarget,
} from "./remoteCommandUtils";
import { libraryClipForRemoteId } from "./remoteLibraryClip";
import { schedulerSwitchCommandFromRemote } from "./remoteSchedulerSwitchCommand";
import type { RemoteServerOptions } from "./remoteServerTypes";
import { remoteTuningCommand } from "./remoteSchedulerSettingsCommand";

export type RemoteCommandResult = { ok: boolean; error?: string };

function libraryClipForId(
  options: RemoteServerOptions,
  clipId: string,
): Record<string, unknown> | null {
  return libraryClipForRemoteId({
    clipId,
    libraryClips: options.getLibraryClips(),
    playbackClip: options.getLibraryPlaybackClip?.(clipId),
  });
}

export function applyRemoteCommand(
  options: RemoteServerOptions,
  payload: unknown,
): RemoteCommandResult {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "invalid_payload" };
  }

  const command = payload as Record<string, unknown>;
  const name = String(command.command ?? "");

  switch (name) {
    case "next":
      options.dispatchPlayerCommand({ type: "next" });
      return { ok: true };
    case "loop-limit-next":
      options.dispatchPlayerCommand({ type: "loop-limit-next" });
      return { ok: true };
    case "previous":
      options.dispatchPlayerCommand({ type: "previous" });
      return { ok: true };
    case "set-playing":
      options.dispatchPlayerCommand({
        type: "set-playing",
        playing: Boolean(command.playing),
      });
      return { ok: true };
    case "toggle-playing": {
      const state = options.getPlayerState() as { playing?: boolean };
      options.dispatchPlayerCommand({
        type: "set-playing",
        playing: !state.playing,
      });
      return { ok: true };
    }
    case "set-blackout":
      options.dispatchPlayerCommand({
        type: "set-blackout",
        enabled: Boolean(command.enabled),
      });
      return { ok: true };
    case "toggle-blackout": {
      const state = options.getPlayerState() as {
        controls?: { blackout?: boolean };
      };
      options.dispatchPlayerCommand({
        type: "set-blackout",
        enabled: !state.controls?.blackout,
      });
      return { ok: true };
    }
    case "set-style":
      if (!isVisualStyle(command.style)) {
        return { ok: false, error: "invalid_style" };
      }
      options.dispatchPlayerCommand({
        type: "set-style",
        style: command.style,
      });
      return { ok: true };
    case "set-track-context": {
      const context =
        command.context === null
          ? null
          : normalizeRemoteTrackContext(command.context);
      if (command.context !== null && !context) {
        return { ok: false, error: "invalid_track_context" };
      }
      options.dispatchPlayerCommand({ type: "set-track-context", context });
      return { ok: true };
    }
    case "set-energy":
    case "set-sensitivity":
    case "set-autoplay-enabled":
    case "set-shuffle-enabled":
    case "set-max-clip-loops":
    case "set-switch-interval": {
      const result = remoteTuningCommand(command);
      if (!result.ok) return result;
      options.dispatchPlayerCommand(result.playerCommand);
      return { ok: true };
    }
    case "set-visual-offset":
      options.dispatchRemoteAction({
        type: "set-visual-offset",
        offsetMs: Math.round(clampNumber(command.value, -500, 500)),
      });
      return { ok: true };
    case "remove-clip":
      if (!isSafeClipId(command.clipId)) {
        return { ok: false, error: "invalid_clip" };
      }
      options.dispatchPlayerCommand({
        type: "remove-clip",
        clipId: String(command.clipId),
      });
      return { ok: true };
    case "remove-clips": {
      const clipIds = Array.isArray(command.clipIds)
        ? command.clipIds.map(String)
        : [];
      if (!clipIds.length || !clipIds.every(isSafeClipId)) {
        return { ok: false, error: "invalid_clip" };
      }
      options.dispatchPlayerCommand({ type: "remove-clips", clipIds });
      return { ok: true };
    }
    case "delete-library-asset":
      if (!isSafeAssetId(command.assetId)) {
        return { ok: false, error: "invalid_asset" };
      }
      playlistClipIdsForAsset(
        options.getPlayerState(),
        String(command.assetId),
      ).forEach((clipId) => {
        options.dispatchPlayerCommand({ type: "remove-clip", clipId });
      });
      options.deleteLibraryAsset(String(command.assetId));
      return { ok: true };
    case "accept-library-review":
      if (!isSafeAssetId(command.assetId)) {
        return { ok: false, error: "invalid_asset" };
      }
      options.acceptLibraryAssetReview?.(String(command.assetId));
      return { ok: true };
    case "play-clip": {
      if (!isSafeClipId(command.clipId)) {
        return { ok: false, error: "invalid_clip" };
      }
      const clipId = String(command.clipId);
      if (!playlistHasClip(options.getPlayerState(), clipId)) {
        const clip = libraryClipForId(options, clipId);
        if (!clip) return { ok: false, error: "invalid_clip" };
        options.dispatchPlayerCommand({ type: "play-library-clip", clip });
        return { ok: true };
      }
      options.dispatchPlayerCommand({ type: "play-clip", clipId });
      return { ok: true };
    }
    case "queue-next": {
      if (!isSafeClipId(command.clipId)) {
        return { ok: false, error: "invalid_clip" };
      }
      const clipId = String(command.clipId);
      if (!playlistHasClip(options.getPlayerState(), clipId)) {
        const clip = libraryClipForId(options, clipId);
        if (!clip) return { ok: false, error: "invalid_clip" };
        options.dispatchPlayerCommand({ type: "queue-clip-next", clip });
        return { ok: true };
      }
      const target = queueNextTarget(options.getPlayerState(), clipId);
      if (!target) return { ok: false, error: "invalid_clip" };
      options.dispatchPlayerCommand({
        type: "reorder-playlist",
        clipId,
        beforeClipId: target.beforeClipId,
      });
      return { ok: true };
    }
    case "reorder-clip": {
      if (!isSafeClipId(command.clipId)) {
        return { ok: false, error: "invalid_clip" };
      }
      const clipId = String(command.clipId);
      const beforeClipId =
        command.beforeClipId === null || command.beforeClipId === undefined
          ? null
          : String(command.beforeClipId);
      if (beforeClipId !== null && !isSafeClipId(beforeClipId)) {
        return { ok: false, error: "invalid_clip" };
      }
      const state = options.getPlayerState();
      if (
        !playlistHasClip(state, clipId) ||
        (beforeClipId !== null && !playlistHasClip(state, beforeClipId))
      ) {
        return { ok: false, error: "invalid_clip" };
      }
      options.dispatchPlayerCommand({
        type: "reorder-playlist",
        clipId,
        beforeClipId,
      });
      return { ok: true };
    }
    case "tap-bpm":
    case "toggle-bpm-lock":
    case "start-live":
    case "start-system-audio":
    case "start-simulator":
    case "stop-beatclock":
      options.dispatchRemoteAction({ type: name });
      return { ok: true };
    case "set-provider-enabled":
      if (!isSafeId(command.providerId)) {
        return { ok: false, error: "invalid_provider" };
      }
      options.dispatchPlayerCommand({
        type: "set-provider-enabled",
        providerId: String(command.providerId),
        enabled: Boolean(command.enabled),
      });
      return { ok: true };
    case "ban-current-clip":
      options.dispatchPlayerCommand({ type: "ban-current-clip" });
      return { ok: true };
    case "set-party-mode":
      if (!isPartyMode(command.mode)) {
        return { ok: false, error: "invalid_payload" };
      }
      options.dispatchPlayerCommand({
        type: "set-party-mode",
        mode: command.mode,
        enabled: Boolean(command.enabled),
      });
      return { ok: true };
    case "refresh-library":
      options.refreshLibrary();
      return { ok: true };
    case "reset-session":
      options.resetPlaybackSession();
      return { ok: true };
    case "open-output":
      options.openOutput(Number(command.displayId));
      return { ok: true };
    case "close-output":
      options.closeOutput();
      return { ok: true };
    case "trigger-scheduler-switch":
      options.dispatchPlayerCommand(
        schedulerSwitchCommandFromRemote(options.getPlayerState(), command),
      );
      return { ok: true };
    default:
      return { ok: false, error: "unknown_command" };
  }
}
