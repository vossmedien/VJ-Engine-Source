import { clamp01, clampNumber } from "./remoteCommandUtils";
import type { RemotePlayerCommand } from "./remoteServerTypes";

const schedulerIntervals = new Set([4, 8, 16, 32, 64, 128, 256, 512]);

type SchedulerSettingsResult =
  | { ok: true; playerCommand: RemotePlayerCommand }
  | { ok: false; error: string };

export function remoteTuningCommand(
  command: Record<string, unknown>,
): SchedulerSettingsResult {
  let settings: Record<string, unknown>;

  switch (String(command.command ?? "")) {
    case "set-energy":
      return {
        ok: true,
        playerCommand: {
          type: "set-energy",
          value: clamp01(Number(command.value)),
        },
      };
    case "set-sensitivity":
      return {
        ok: true,
        playerCommand: {
          type: "set-sensitivity",
          value: clamp01(Number(command.value)),
        },
      };
    case "set-autoplay-enabled":
      settings = { enabled: Boolean(command.enabled) };
      break;
    case "set-shuffle-enabled":
      settings = { shuffle: Boolean(command.enabled) };
      break;
    case "set-max-clip-loops":
      settings = { maxClipLoops: clampNumber(command.value, 1, 8) };
      break;
    case "set-switch-interval": {
      const intervalBeats = Number(command.value);

      if (!schedulerIntervals.has(intervalBeats)) {
        return { ok: false, error: "invalid_switch_interval" };
      }

      settings = { intervalBeats };
      break;
    }
    default:
      return { ok: false, error: "unsupported_scheduler_setting" };
  }

  return {
    ok: true,
    playerCommand: { type: "set-scheduler-settings", settings },
  };
}
